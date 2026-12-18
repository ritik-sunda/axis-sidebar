// =========================================================
// AXIS BACKUP AND RESTORE
// ---------------------------------------------------------
// A backup is one file:
//   "AXIS-BACKUP 1 <json byte length>\n" + JSON + the image/video files, back to back
// The JSON says where each file starts, so restoring never has to load a
// big video into a string.
// Open tabs aren't saved (they belong to this computer's Chrome).
// =========================================================
(function () {
    "use strict";

    const MAGIC = "AXIS-BACKUP";
    const FORMAT = 1;
    const STORAGE_KEYS = ["spaces", "pins", "pinFolders", "favorites", "activeSpaceId", "ntpTheme"];

    class BackupError extends Error { }

    function readJsonKey(key) {
        const raw = localStorage.getItem(key);
        if (raw == null) return null;
        try {
            return JSON.parse(raw);
        } catch {
            return raw;
        }
    }

    // A backup is just a file and could have been edited, so it's checked before use
    const LINK_PROTOCOLS = new Set(["http:", "https:", "file:", "ftp:", "chrome:", "chrome-extension:", "edge:", "about:"]);

    function parseUrl(raw) {
        try {
            return new URL(raw);
        } catch {
            return null;
        }
    }

    // Icons may only come from the pinned site itself (or be stored in the file)
    function safeIcon(icon, pageUrl) {
        const url = parseUrl(icon);
        if (!url) return "";
        if (url.protocol === "data:") return /^data:image\//i.test(icon) ? icon : "";
        if (url.protocol === "chrome-extension:") return url.hostname === chrome.runtime.id ? icon : "";
        if (url.protocol !== "https:" && url.protocol !== "http:") return "";
        const site = parseUrl(pageUrl)?.hostname.replace(/^www\./, "");
        return site && (url.hostname === site || url.hostname.endsWith("." + site)) ? icon : "";
    }

    // No javascript:, data: or other script-like addresses
    function safeLinks(list) {
        if (!Array.isArray(list)) return null;
        return list.filter(p => typeof p?.url === "string" && LINK_PROTOCOLS.has(parseUrl(p.url)?.protocol))
            .map(p => ({ ...p, favIconUrl: safeIcon(p.favIconUrl, p.url) }));
    }

    // Theme values go into styles: nothing that could load a remote file
    function safeStyle(value) {
        if (typeof value === "string") return /url\s*\(|image-set\s*\(|\\/i.test(value) ? "" : value;
        if (Array.isArray(value)) return value.map(safeStyle);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, safeStyle(v)]));
        return value;
    }

    function sanitise(data) {
        data.spaces = data.spaces.filter(s => s && typeof s === "object");
        data.spaces.forEach(s => { if (s.themeConfig) s.themeConfig = safeStyle(s.themeConfig); });
        data.pins = safeLinks(data.pins);
        data.favorites = safeLinks(data.favorites);
        data.pinFolders = Array.isArray(data.pinFolders) ? data.pinFolders : null;
        data.ntpTheme = data.ntpTheme && typeof data.ntpTheme === "object" ? safeStyle(data.ntpTheme) : null;
        return data;
    }

    async function mediaInUse() {
        const ids = [...AxisMedia.referencedIds()];
        const records = [];
        for (const id of ids) {
            const record = await AxisMedia.get(id).catch(() => null);
            if (record?.blob) records.push(record);
        }
        return records;
    }

    function summarise(data, media) {
        const arr = v => (Array.isArray(v) ? v : []);
        return {
            spaces: arr(data.spaces).length,
            pins: arr(data.pins).length,
            folders: arr(data.pinFolders).length,
            favorites: arr(data.favorites).length,
            media: media.length,
            mediaBytes: media.reduce((n, m) => n + (m.size || 0), 0)
        };
    }

    async function currentSummary() {
        const data = {};
        STORAGE_KEYS.forEach(k => (data[k] = readJsonKey(k)));
        const media = (await mediaInUse()).map(r => ({ size: r.blob.size }));
        return summarise(data, media);
    }

    async function createBackup({ includeMedia }) {
        const data = {};
        STORAGE_KEYS.forEach(k => (data[k] = readJsonKey(k)));
        const { googleSuggestions = false } = await chrome.storage.local.get({ googleSuggestions: false });
        data.settings = { googleSuggestions: Boolean(googleSuggestions) };

        const records = includeMedia ? await mediaInUse() : [];
        let offset = 0;
        const media = records.map(r => {
            const entry = {
                id: r.id, kind: r.kind, width: r.width, height: r.height,
                name: r.name || "", type: r.blob.type || "", size: r.blob.size, offset
            };
            offset += r.blob.size;
            return entry;
        });

        const meta = {
            app: "Axis Sidebar",
            format: FORMAT,
            version: chrome.runtime.getManifest().version,
            created: new Date().toISOString(),
            data,
            media
        };
        const json = new TextEncoder().encode(JSON.stringify(meta));
        const header = `${MAGIC} ${FORMAT} ${json.byteLength}\n`;
        const blob = new Blob([header, json, ...records.map(r => r.blob)], { type: "application/octet-stream" });
        return { blob, summary: summarise(data, media) };
    }

    async function isBackup(file) {
        if (!file || file.size < MAGIC.length) return false;
        const start = await file.slice(0, MAGIC.length).text().catch(() => "");
        return start === MAGIC;
    }

    async function readBackup(file) {
        if (!(await isBackup(file))) throw new BackupError("This isn't an Axis backup file.");
        const head = await file.slice(0, 64).text();
        const match = /^AXIS-BACKUP (\d+) (\d+)\n/.exec(head);
        if (!match) throw new BackupError("This backup file is damaged.");
        const format = Number(match[1]);
        if (format > FORMAT) throw new BackupError("This backup was made by a newer version of Axis. Update Axis and try again.");
        const headerBytes = new TextEncoder().encode(match[0]).byteLength;
        const jsonBytes = Number(match[2]);
        if (headerBytes + jsonBytes > file.size) throw new BackupError("This backup file is incomplete.");

        let meta;
        try {
            meta = JSON.parse(await file.slice(headerBytes, headerBytes + jsonBytes).text());
        } catch {
            throw new BackupError("This backup file is damaged.");
        }
        const data = meta?.data;
        if (!data || !Array.isArray(data.spaces) || !data.spaces.length) throw new BackupError("This backup has no spaces in it.");

        const binStart = headerBytes + jsonBytes;
        const media = (Array.isArray(meta.media) ? meta.media : []).filter(m =>
            m && typeof m.id === "string" && Number.isFinite(m.offset) && Number.isFinite(m.size) &&
            binStart + m.offset + m.size <= file.size);
        return { meta, data, media, file, binStart, summary: summarise(data, media) };
    }

    // Replaces what's in Axis with the backup. Returns what's needed to undo it.
    async function restore(parsed) {
        const undo = { storage: {}, settings: null };
        STORAGE_KEYS.forEach(k => (undo.storage[k] = localStorage.getItem(k)));
        undo.settings = await chrome.storage.local.get({ googleSuggestions: false });

        // Files first, so themes never point at something missing
        const restored = new Set();
        for (const m of parsed.media) {
            const blob = parsed.file.slice(parsed.binStart + m.offset, parsed.binStart + m.offset + m.size, m.type || "");
            try {
                await AxisMedia.restoreRecord({ id: m.id, blob, kind: m.kind, width: m.width, height: m.height, name: m.name });
                restored.add(m.id);
            } catch (e) {
                console.warn("Axis: skipped a theme file from the backup", e);
            }
        }

        const data = sanitise(JSON.parse(JSON.stringify(parsed.data)));
        // A theme whose file wasn't in the backup falls back to its colours
        for (const space of data.spaces) {
            const media = space?.themeConfig?.media;
            if (media?.id && !restored.has(media.id) && !(await AxisMedia.get(media.id).catch(() => null))) media.enabled = false;
        }
        // ...and so does a new tab theme (the shared one, or a space's own)
        const ntpLooks = [data.ntpTheme, ...Object.values(data.ntpTheme?.spaces || {})];
        for (const look of ntpLooks) {
            const ownMedia = look?.own?.media;
            if (ownMedia?.id && !restored.has(ownMedia.id) && !(await AxisMedia.get(ownMedia.id).catch(() => null))) ownMedia.enabled = false;
        }

        const spaceIds = data.spaces.map(s => String(s.id));
        const active = spaceIds.includes(String(data.activeSpaceId)) ? String(data.activeSpaceId) : spaceIds[0];
        data.activeSpaceId = active;

        for (const key of STORAGE_KEYS) {
            const value = data[key];
            if (value == null) localStorage.removeItem(key);
            else localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
        }
        // A backup may turn Google suggestions off, never on: that sends what you type to Google
        if (data.settings?.googleSuggestions === false) {
            await chrome.storage.local.set({ googleSuggestions: false });
        }

        // Tabs open right now belonged to the old spaces: put them in the active one
        const { tabSpaceMap = {} } = await chrome.storage.local.get({ tabSpaceMap: {} });
        undo.tabSpaceMap = { ...tabSpaceMap };
        Object.keys(tabSpaceMap).forEach(tabId => {
            if (!spaceIds.includes(String(tabSpaceMap[tabId]))) tabSpaceMap[tabId] = active;
        });
        await chrome.storage.local.set({ tabSpaceMap, activeSpaceId: active });
        return undo;
    }

    async function undoRestore(undo) {
        for (const key of STORAGE_KEYS) {
            const raw = undo.storage[key];
            if (raw == null) localStorage.removeItem(key);
            else localStorage.setItem(key, raw);
        }
        const updates = { googleSuggestions: Boolean(undo.settings?.googleSuggestions) };
        if (undo.tabSpaceMap) updates.tabSpaceMap = undo.tabSpaceMap;
        const active = undo.storage.activeSpaceId;
        if (active) updates.activeSpaceId = active;
        await chrome.storage.local.set(updates);
    }

    globalThis.AxisBackup = { BackupError, createBackup, readBackup, isBackup, restore, undoRestore, currentSummary };
})();
