// =========================================================
// AXIS MEDIA STORE (shared by the sidebar, theme editor, new tab page and cropper)
// ---------------------------------------------------------
// Image/video themes are too big for localStorage, so the files live in the
// extension's IndexedDB (shared by every Axis page). Themes only store a small
// reference: { id, kind, width, height, crop: {x, y, w, h}, isLight }.
// crop is a fraction (0..1) of the original image/video.
// =========================================================
const AxisMedia = (() => {
    const DB_NAME = "axis-media";
    const STORE = "media";
    const MAX_BYTES = 200 * 1024 * 1024; // 200 MB per file
    const urlCache = new Map();
    let dbPromise = null;

    function openDb() {
        if (!dbPromise) {
            dbPromise = new Promise((resolve, reject) => {
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            });
        }
        return dbPromise;
    }

    async function run(mode, fn) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const result = fn(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(result && "result" in result ? result.result : undefined);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    }

    const put = (record) => run("readwrite", store => store.put(record));
    const get = (id) => run("readonly", store => store.get(id));
    const allKeys = () => run("readonly", store => store.getAllKeys());

    async function remove(id) {
        if (urlCache.has(id)) {
            URL.revokeObjectURL(urlCache.get(id));
            urlCache.delete(id);
        }
        await run("readwrite", store => store.delete(id));
    }

    // blob: URL for a stored file (cached per page)
    async function getUrl(id) {
        if (!id) return null;
        if (urlCache.has(id)) return urlCache.get(id);
        const record = await get(id);
        if (!record || !record.blob) return null;
        const url = URL.createObjectURL(record.blob);
        urlCache.set(id, url);
        return url;
    }

    // Reads size/type of a picked file; rejects anything that isn't a playable image/video
    function inspectFile(file) {
        return new Promise((resolve, reject) => {
            if (!file) return reject(new Error("No file selected."));
            const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : null;
            if (!kind) return reject(new Error("Please choose an image or a video file."));
            if (file.size > MAX_BYTES) return reject(new Error("That file is over 200 MB. Please choose a smaller one."));

            const url = URL.createObjectURL(file);
            const done = (ok, w, h) => {
                URL.revokeObjectURL(url);
                if (ok && w > 0 && h > 0) resolve({ kind, width: w, height: h });
                else reject(new Error("This file couldn't be opened. Try a JPG, PNG, WebP, GIF, MP4 or WebM."));
            };
            if (kind === "image") {
                const img = new Image();
                img.onload = () => done(true, img.naturalWidth, img.naturalHeight);
                img.onerror = () => done(false);
                img.src = url;
            } else {
                const video = document.createElement("video");
                video.preload = "metadata";
                video.muted = true;
                video.onloadedmetadata = () => done(true, video.videoWidth, video.videoHeight);
                video.onerror = () => done(false);
                video.src = url;
            }
        });
    }

    // Saves a picked file and returns its new id
    async function saveFile(file) {
        const info = await inspectFile(file);
        const id = "media-" + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36));
        await put({ id, blob: file, kind: info.kind, width: info.width, height: info.height, name: file.name, created: Date.now() });
        return { id, ...info };
    }

    // Biggest crop with the given shape (width / height), centred
    function defaultCrop(mediaW, mediaH, aspect) {
        let w = (aspect * mediaH) / mediaW;
        let h = 1;
        if (w > 1) {
            w = 1;
            h = mediaW / (aspect * mediaH);
        }
        return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    }

    // Where to place the full image/video so the chosen crop fills a W x H box.
    // If the box has a different shape than the crop, it zooms to cover and
    // keeps the crop centred, never showing empty edges.
    function layout(boxW, boxH, mediaW, mediaH, crop) {
        const c = crop || defaultCrop(mediaW, mediaH, boxW / boxH);
        let scale = Math.max(boxW / (c.w * mediaW), boxH / (c.h * mediaH));
        scale = Math.max(scale, boxW / mediaW, boxH / mediaH);
        const width = mediaW * scale;
        const height = mediaH * scale;
        let left = boxW / 2 - (c.x + c.w / 2) * width;
        let top = boxH / 2 - (c.y + c.h / 2) * height;
        left = Math.min(0, Math.max(boxW - width, left));
        top = Math.min(0, Math.max(boxH - height, top));
        return { width, height, left, top };
    }

    function applyLayout(el, box, meta) {
        const rect = box.getBoundingClientRect();
        if (!rect.width || !rect.height || !meta.width || !meta.height) return;
        const l = layout(rect.width, rect.height, meta.width, meta.height, meta.crop);
        el.style.position = "absolute";
        el.style.maxWidth = "none";
        el.style.width = l.width + "px";
        el.style.height = l.height + "px";
        el.style.left = l.left + "px";
        el.style.top = l.top + "px";
    }

    // Creates an <img>/<video> showing the crop inside `box`, kept fitted on resize.
    // Returns { element, setPlaying(bool), destroy() }.
    async function mount(box, meta, { autoplay = true } = {}) {
        const url = await getUrl(meta.id);
        if (!url) return null;
        const still = meta.kind === "video" ? await getStillUrl(meta.id).catch(() => null) : null;
        const el = document.createElement(meta.kind === "video" ? "video" : "img");
        el.className = "axis-media-el";
        el.draggable = false;
        if (meta.kind === "video") {
            el.muted = true;
            el.loop = true;
            el.playsInline = true;
            el.preload = "auto";
            el.autoplay = autoplay;
            el.setAttribute("muted", "");
            // A saved first frame shows straight away while the video loads
            if (still) el.poster = still;
        } else {
            el.alt = "";
        }
        el.src = url;
        box.appendChild(el);
        applyLayout(el, box, meta);
        const ro = new ResizeObserver(() => applyLayout(el, box, meta));
        ro.observe(box);
        if (meta.kind === "video" && !still) {
            el.addEventListener("loadeddata", () => saveStill(meta.id, el), { once: true });
        }
        return {
            element: el,
            still,
            setPlaying(play) {
                if (meta.kind !== "video") return;
                if (play) el.play().catch(() => { });
                else el.pause();
            },
            destroy() {
                ro.disconnect();
                if (meta.kind === "video") el.pause();
                el.remove();
            }
        };
    }

    // ---------------------------------------------------------
    // Video stills: the first frame, saved as a small JPEG next to the video
    // ("<id>#still"), shown while the video itself loads next time
    // ---------------------------------------------------------
    const STILL = "#still";

    async function getStillUrl(id) {
        return getUrl(id + STILL);
    }

    async function saveStill(id, video) {
        try {
            if (!video.videoWidth || !video.videoHeight) return;
            if (await get(id + STILL)) return;
            const scale = Math.min(1, 1600 / video.videoWidth);
            const canvas = document.createElement("canvas");
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
            if (blob) await put({ id: id + STILL, blob, kind: "still", created: Date.now() });
        } catch { /* no still this time */ }
    }

    // Resolves once a mounted picture can be shown without a blank moment:
    // an image is decoded; a video has its first frame (or its still is ready).
    // false if it can't be opened (gives up after 10 s).
    function whenReady(mounted) {
        const el = mounted.element;
        return new Promise((resolve) => {
            const timer = setTimeout(() => resolve(false), 10000);
            const done = (ok) => { clearTimeout(timer); resolve(ok); };
            if (el.tagName === "IMG") {
                const decode = () => (el.decode ? el.decode() : Promise.resolve()).then(() => done(true), () => done(el.naturalWidth > 0));
                if (el.complete && el.naturalWidth) decode();
                else {
                    el.addEventListener("load", decode, { once: true });
                    el.addEventListener("error", () => done(false), { once: true });
                }
                return;
            }
            if (el.readyState >= 2) return done(true);
            el.addEventListener("loadeddata", () => done(true), { once: true });
            el.addEventListener("error", () => done(false), { once: true });
            if (mounted.still) {
                const img = new Image();
                img.src = mounted.still;
                img.decode().then(() => done(true), () => { });
            }
        });
    }

    // ---------------------------------------------------------
    // Average colour of each picture: the placeholder while it loads
    // (localStorage, so it's there on the very first paint)
    // ---------------------------------------------------------
    const TINTS_KEY = "axisMediaTints";

    function tint(id) {
        try {
            const value = (JSON.parse(localStorage.getItem(TINTS_KEY)) || {})[id];
            return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
        } catch {
            return null;
        }
    }

    function rememberTint(id, el) {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = 8;
            canvas.height = 8;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(el, 0, 0, 8, 8);
            const data = ctx.getImageData(0, 0, 8, 8).data;
            const sum = [0, 0, 0];
            for (let i = 0; i < data.length; i += 4) {
                sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2];
            }
            const value = "#" + sum.map(v => Math.round(v / (data.length / 4)).toString(16).padStart(2, "0")).join("");
            const tints = JSON.parse(localStorage.getItem(TINTS_KEY) || "{}") || {};
            if (tints[id] === value) return;
            delete tints[id];
            tints[id] = value;
            const ids = Object.keys(tints);
            ids.slice(0, Math.max(0, ids.length - 40)).forEach(old => delete tints[old]);
            localStorage.setItem(TINTS_KEY, JSON.stringify(tints));
        } catch { /* not readable (no frame yet): no placeholder colour */ }
    }

    // Average brightness (0..1) of the cropped area, to choose dark or light text
    function sampleLuminance(source, mediaW, mediaH, crop) {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = 24;
            canvas.height = 24;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(source, crop.x * mediaW, crop.y * mediaH, crop.w * mediaW, crop.h * mediaH, 0, 0, 24, 24);
            const data = ctx.getImageData(0, 0, 24, 24).data;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4) {
                sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
            }
            return sum / (data.length / 4);
        } catch {
            return 0.3;
        }
    }

    // Ids still used by a sidebar theme or the new tab theme
    function referencedIds() {
        const ids = new Set();
        const spaceIds = new Set();
        try {
            (JSON.parse(localStorage.getItem("spaces")) || []).forEach(s => {
                spaceIds.add(String(s?.id));
                const id = s?.themeConfig?.media?.id;
                if (id) ids.add(id);
            });
        } catch { }
        try {
            const ntp = JSON.parse(localStorage.getItem("ntpTheme"));
            if (ntp?.own?.media?.id) ids.add(ntp.own.media.id);
            if (ntp?.media?.id) ids.add(ntp.media.id); // older format
            // "Different for each space": every space's own new tab image/video
            // (a deleted space's new tab theme doesn't keep its file)
            Object.entries(ntp?.spaces || {}).forEach(([spaceId, t]) => {
                if (t?.own?.media?.id && (!spaceIds.size || spaceIds.has(spaceId))) ids.add(t.own.media.id);
            });
            // (ntp.matchCrops only borrows a sidebar's file, so it doesn't keep it alive)
        } catch { }
        return ids;
    }

    // Deletes files nothing uses any more (skips very recent uploads that are
    // still waiting in the area-selection window)
    async function cleanupUnused() {
        try {
            const keep = referencedIds();
            const keys = await allKeys();
            for (const id of keys) {
                if (keep.has(id)) continue;
                if (typeof id === "string" && id.endsWith(STILL) && keep.has(id.slice(0, -STILL.length))) continue;
                const record = await get(id);
                if (record && Date.now() - (record.created || 0) < 30 * 60 * 1000) continue;
                await remove(id);
            }
        } catch (e) {
            console.warn("Axis media cleanup skipped:", e);
        }
    }

    // Sidebar shape used for cropping when we can't measure the real one
    const SIDEBAR_ASPECT = 270 / 780;

    // Backup restore: puts a file back under its original id
    async function restoreRecord(record) {
        if (!record || typeof record.id !== "string" || !(record.blob instanceof Blob)) throw new Error("Bad media record");
        if (!["image", "video"].includes(record.kind)) throw new Error("Bad media kind");
        if (urlCache.has(record.id)) {
            URL.revokeObjectURL(urlCache.get(record.id));
            urlCache.delete(record.id);
        }
        await put({ ...record, created: Date.now() });
    }

    return {
        saveFile, get, remove, getUrl, defaultCrop, layout, applyLayout, mount, sampleLuminance, cleanupUnused,
        referencedIds, restoreRecord, SIDEBAR_ASPECT, whenReady, tint, rememberTint
    };
})();

// =========================================================
// GLOW POSITIONS ("lights") for custom colour themes
// ---------------------------------------------------------
// A custom theme is colour 1 as the background, with colour 2 and colour 3
// glowing from two spots. themeConfig.lights = [{x, y}, {x, y}] holds those
// spots in % of the area being painted (dragged on the theme panel's board).
// Themes saved before this have no lights and keep the old corners.
// =========================================================
const AxisLights = (() => {
    const SIDEBAR = [{ x: 10, y: 10 }, { x: 90, y: 90 }];
    // Glow radius: a multiple of the normal size (1 = 100%)
    const RADIUS_MIN = 0.4;
    const RADIUS_MAX = 2;

    // Only real numbers count (a missing or odd value keeps the default spot)
    function clamp(value, fallback) {
        return typeof value === "number" && Number.isFinite(value)
            ? Math.min(100, Math.max(0, Math.round(value * 10) / 10))
            : fallback;
    }

    function clampRadius(value) {
        return typeof value === "number" && Number.isFinite(value)
            ? Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(value * 100) / 100))
            : 1;
    }

    // The two glows for a theme: spot (defaults: where each page always put them) and radius
    function read(config, defaults = SIDEBAR) {
        const saved = config && Array.isArray(config.lights) ? config.lights : [];
        return defaults.map((d, i) => ({
            x: clamp(saved[i] && saved[i].x, d.x),
            y: clamp(saved[i] && saved[i].y, d.y),
            r: clampRadius(saved[i] && saved[i].r)
        }));
    }

    function has(config) {
        return Boolean(config && Array.isArray(config.lights) && config.lights.length);
    }

    // "75% 70%" at radius 1: the ellipse's size as a share of the area's width
    // and height (not "reach the farthest corner"), so a glow stays the same share
    // of a tall sidebar, a wide new tab or the square theme board, and colour 1
    // still shows between glows placed in opposite corners.
    function size(l) {
        const r = clampRadius(l && l.r);
        return `${Math.round(75 * r * 10) / 10}% ${Math.round(70 * r * 10) / 10}%`;
    }

    // background-image for the two glows
    function gradient(colors, lights, fade = 70) {
        const glow = [colors[1] || colors[0], colors[2]];
        return lights.map((l, i) =>
            `radial-gradient(ellipse ${size(l)} at ${l.x}% ${l.y}%, ${glow[i] || "transparent"} 0%, transparent ${fade}%)`
        ).join(", ");
    }

    return { SIDEBAR, RADIUS_MIN, RADIUS_MAX, read, has, clamp, clampRadius, size, gradient };
})();

// =========================================================
// NEW TAB THEME SETTINGS (shared by the new tab page, its theme panel and the cropper)
// ---------------------------------------------------------
// localStorage "ntpTheme":
// {
//   version: 2,
//   perSpace: false,          // "Different for each space"
//   mode: "match" | "own",    // \
//   matchMedia: true/false,   //  } the theme every space uses (or spaces you haven't customised)
//   own: { ... },             // /
//   spaces: { [spaceId]: { mode, matchMedia, own } },  // each space's theme when perSpace is on
//   matchCrops: { [mediaId]: { crop, isLight } }       // new-tab area for each sidebar image/video
// }
//   mode "match": follow the space's sidebar colours (and its image/video if matchMedia)
//   mode "own":   own: { theme, colors, customColors, font, media } (same shape as a space's themeConfig)
//
// read() gives the settings for the ACTIVE space (or the shared ones when perSpace
// is off), and write() saves them back to the same place. So the theme panel and
// the area selector edit "the new tab you're looking at" without knowing which.
// =========================================================
const AxisNtpTheme = (() => {
    const KEY = "ntpTheme";
    const defaultOwn = () => ({
        theme: "custom",
        font: "default",
        colors: ["#101a14", "#1f8a55"],
        customColors: ["#101a14", "#1f8a55"]
    });

    const copy = (v) => JSON.parse(JSON.stringify(v));

    function cleanOwn(own) {
        const o = { ...defaultOwn(), ...(own && typeof own === "object" ? own : {}) };
        if (!Array.isArray(o.colors) || !o.colors.length) o.colors = defaultOwn().colors;
        if (!Array.isArray(o.customColors) || !o.customColors.length) o.customColors = [...o.colors];
        return o;
    }

    function cleanLook(t) {
        return {
            mode: t && t.mode === "own" ? "own" : "match",
            matchMedia: Boolean(t && t.matchMedia),
            own: cleanOwn(t && t.own)
        };
    }

    // Also upgrades the earlier { mode: "preset"|"custom"|"media", preset, colors, media } format
    function normalizeRaw(raw) {
        const t = raw && typeof raw === "object" ? copy(raw) : {};
        if (t.version === 2) {
            const spaces = {};
            if (t.spaces && typeof t.spaces === "object") {
                Object.entries(t.spaces).forEach(([id, look]) => { if (look && typeof look === "object") spaces[id] = cleanLook(look); });
            }
            return {
                version: 2,
                perSpace: Boolean(t.perSpace),
                ...cleanLook(t),
                spaces,
                matchCrops: t.matchCrops && typeof t.matchCrops === "object" ? t.matchCrops : {}
            };
        }
        const own = defaultOwn();
        if (Array.isArray(t.colors) && t.colors.length) {
            own.colors = [...t.colors];
            own.customColors = [...t.colors];
        }
        if (t.mode === "preset" && t.preset) own.theme = t.preset;
        if (t.media) own.media = { ...t.media, enabled: t.mode === "media" };
        return {
            version: 2,
            perSpace: false,
            mode: t.mode && t.mode !== "match" ? "own" : "match",
            matchMedia: false,
            own,
            spaces: {},
            matchCrops: {}
        };
    }

    function readRaw() {
        try {
            return normalizeRaw(JSON.parse(localStorage.getItem(KEY)));
        } catch {
            return normalizeRaw(null);
        }
    }

    function spaceIds() {
        try {
            const spaces = JSON.parse(localStorage.getItem("spaces"));
            return Array.isArray(spaces) ? spaces.map(s => String(s.id)) : [];
        } catch {
            return [];
        }
    }

    function activeSpaceId() {
        const ids = spaceIds();
        const id = localStorage.getItem("activeSpaceId");
        return ids.includes(String(id)) ? String(id) : (ids[0] || null);
    }

    function saveRaw(raw) {
        // Forget themes of spaces that no longer exist (and the files only they used)
        const ids = new Set(spaceIds());
        if (ids.size) Object.keys(raw.spaces).forEach(id => { if (!ids.has(id)) delete raw.spaces[id]; });
        localStorage.setItem(KEY, JSON.stringify(normalizeRaw(raw)));
    }

    // Settings for one space: its own when perSpace is on and it has some,
    // otherwise the shared ones
    function lookFor(raw, spaceId) {
        if (raw.perSpace && spaceId != null && raw.spaces[String(spaceId)]) return copy(raw.spaces[String(spaceId)]);
        return { mode: raw.mode, matchMedia: raw.matchMedia, own: copy(raw.own) };
    }

    // { version, perSpace, scope, mode, matchMedia, own, matchCrops } for the active space
    function read(spaceId) {
        const raw = readRaw();
        const scope = raw.perSpace ? String(spaceId ?? activeSpaceId() ?? "") || null : null;
        return {
            version: 2,
            perSpace: raw.perSpace,
            scope,
            customised: Boolean(scope && raw.spaces[scope]),
            ...lookFor(raw, scope),
            matchCrops: raw.matchCrops
        };
    }

    // Saves what read() gave (after changes) back where it came from
    function write(view) {
        const raw = readRaw();
        const look = cleanLook(view);
        raw.matchCrops = view && view.matchCrops && typeof view.matchCrops === "object" ? view.matchCrops : raw.matchCrops;
        const scope = view && "scope" in view ? view.scope : (raw.perSpace ? activeSpaceId() : null);
        if (raw.perSpace && scope) {
            raw.spaces[String(scope)] = look;
        } else {
            raw.mode = look.mode;
            raw.matchMedia = look.matchMedia;
            raw.own = look.own;
        }
        saveRaw(raw);
    }

    // "Different for each space" on/off. Turning it on changes nothing you can
    // see: every space starts from the shared theme until you change it.
    function setPerSpace(enabled) {
        const raw = readRaw();
        raw.perSpace = Boolean(enabled);
        saveRaw(raw);
    }

    // Puts a space back on the shared theme
    function resetSpace(spaceId) {
        const raw = readRaw();
        delete raw.spaces[String(spaceId)];
        saveRaw(raw);
    }

    return { read, write, readRaw, setPerSpace, resetSpace };
})();
