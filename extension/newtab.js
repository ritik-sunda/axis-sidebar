// =========================================================
// AXIS NEW TAB PAGE
// ---------------------------------------------------------
// Chrome blocks extensions from its built-in New Tab page, so the hover
// sidebar could never appear there. Axis replaces the new tab page with this
// one (chrome_url_overrides) and loads content.js here too, so the sidebar,
// theme editor and command bar all work exactly like on normal websites.
//
// Note: Chrome always gives keyboard focus to the address bar on a new tab,
// so typing goes there first. Clicking the search box (or clicking the page
// and typing) opens the Axis command bar.
// =========================================================

const PRESET_BACKGROUNDS = {
    "ocean": {
        bg: "#102238",
        img: "radial-gradient(circle at 90% 10%, #6d28d955, transparent 55%), radial-gradient(circle at 10% 90%, #14b8a644, transparent 60%), linear-gradient(160deg, rgba(16, 34, 56, 0.9), rgba(22, 78, 99, 0.9))"
    },
    "sunset": {
        bg: "#271428",
        img: "radial-gradient(circle at 90% 10%, #f43f5e55, transparent 55%), radial-gradient(circle at 10% 90%, #facc1544, transparent 60%), linear-gradient(160deg, rgba(39, 20, 40, 0.9), rgba(78, 22, 22, 0.9))"
    },
    "Forest Mint": {
        bg: "#2a3a2d",
        img: "radial-gradient(circle at 90% 10%, #86c99d55, transparent 55%), radial-gradient(circle at 10% 90%, #4ade8044, transparent 60%), linear-gradient(160deg, rgba(42, 58, 45, 0.9), rgba(34, 46, 37, 0.9))"
    },
    "Cyber Neon": {
        bg: "#1a1a2e",
        img: "radial-gradient(circle at 90% 10%, #a78bfa55, transparent 55%), radial-gradient(circle at 10% 90%, #14b8a644, transparent 60%), linear-gradient(160deg, rgba(26, 26, 46, 0.9), rgba(139, 92, 246, 0.9))"
    },
    "default": {
        bg: "#1e1e2e",
        img: "radial-gradient(circle at 50% 0%, rgba(167, 139, 250, 0.12), transparent 70%)"
    }
};

const FONT_MAP = {
    "default": "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    "sf-pro": '-apple-system, BlinkMacSystemFont, "SF Pro", "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif',
    "serif": "Georgia, 'Times New Roman', serif",
    "monospace": "'Courier New', Courier, monospace",
    "cursive": "'Comic Sans MS', cursive, sans-serif"
};

// Only real #rrggbb / #rgb colours make it into CSS
function safeColor(value, fallback) {
    return typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : fallback;
}

function colorLuminance(hex) {
    let h = String(hex || "").replace(/^#/, "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Same rule the sidebar uses: base colour counts most, then the two glows
function isThemeLight([base, glow, secondary]) {
    const parts = [[base, 0.5], [glow, 0.35], [secondary, 0.15]]
        .map(([c, w]) => [colorLuminance(c), w])
        .filter(([l]) => l !== null);
    if (!parts.length) return false;
    const total = parts.reduce((s, [, w]) => s + w, 0);
    return parts.reduce((s, [l, w]) => s + l * w, 0) / total > 0.58;
}

function getActiveSpace() {
    let spaces = [];
    try {
        spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    } catch {
        spaces = [];
    }
    if (!Array.isArray(spaces) || !spaces.length) return null;
    const activeId = localStorage.getItem("activeSpaceId");
    return spaces.find(s => String(s.id) === String(activeId)) || spaces[0];
}

// =========================================================
// NEW TAB THEME (separate from the sidebar)
// ---------------------------------------------------------
// Settings live in localStorage "ntpTheme" (see AxisNtpTheme in media-store.js):
//   mode "match": follow the active space. Its colours always; its image/video
//                 too once you've chosen "Match sidebar" and picked the area
//                 for the new tab (matchMedia + matchCrops).
//   mode "own":   the new tab's own theme, edited with the same theme panel
//                 the sidebar uses (embedded below the Match sidebar option).
// =========================================================
function writeNtpTheme(theme) {
    AxisNtpTheme.write(theme);
    applyNtpTheme(); // storage events don't fire in the page that made the change
}

const NTP_LIGHTS = [{ x: 10, y: 8 }, { x: 90, y: 92 }];

// Background for a colour theme config ({ theme, colors/customColors })
function colourBackground(config) {
    const theme = config.theme || "default";
    if (theme === "custom") {
        const colors = config.customColors || config.colors || [];
        const base = safeColor(colors[0], "#1e1e2e");
        const glow = safeColor(colors[1], base);
        const secondary = safeColor(colors[2], "transparent");
        // Glows from where they were placed on the theme board (the new tab's own
        // corners for themes that were never placed)
        const lights = AxisLights.read(config, NTP_LIGHTS);
        return {
            bg: base,
            img: AxisLights.gradient([base, glow, secondary], lights),
            light: isThemeLight([base, glow, secondary])
        };
    }
    const preset = PRESET_BACKGROUNDS[theme] || PRESET_BACKGROUNDS.default;
    return { bg: preset.bg, img: preset.img, light: false };
}

function activeSpaceConfig() {
    const space = getActiveSpace();
    return (space && space.themeConfig) || { theme: "custom", colors: ["#101a14", "#1f8a55"] };
}

function activeSpaceMedia() {
    const config = activeSpaceConfig();
    return config.media && config.media.enabled ? config.media : null;
}

// =========================================================
// IMAGE / VIDEO BACKGROUND
// ---------------------------------------------------------
// The colour theme is painted underneath and the picture on a layer above.
// A new picture loads hidden; what's on screen stays until it's ready, then
// everything changes in one step (no flash of the colour theme in between).
// A fresh new tab starts with the picture's own average colour (and a
// video's saved first frame) instead of the colour theme, once the picture
// has been seen before.
// =========================================================
const ntpMediaEntries = new Map(); // key -> { key, media, mount, ready, promise } (oldest first)
const ntpFailedMedia = new Set();
const NTP_MEDIA_KEEP = 2;
const NTP_PICTURE_WAIT_MS = 500;
let ntpShownKey = null;
let ntpThemeToken = 0;
let ntpPainted = false;

function ntpMediaKeyOf(media) {
    return media.id + "|" + JSON.stringify(media.crop || {});
}

function updateNtpPlayback() {
    const playing = document.visibilityState === "visible";
    ntpMediaEntries.forEach(entry => {
        if (entry.mount) entry.mount.setPlaying(playing && entry.key === ntpShownKey);
    });
}

function showNtpMediaEntry(entry) {
    ntpShownKey = entry ? entry.key : null;
    ntpMediaEntries.forEach(e => {
        if (e.mount) e.mount.element.style.visibility = e === entry ? "visible" : "hidden";
    });
    updateNtpPlayback();
}

function loadNtpMedia(media, key) {
    const existing = ntpMediaEntries.get(key);
    if (existing) {
        ntpMediaEntries.delete(key);
        ntpMediaEntries.set(key, existing);
        return existing.promise;
    }
    const entry = { key, media, mount: null, ready: false, promise: null };
    entry.promise = (async () => {
        const layer = document.getElementById("ntp-media-layer");
        const mount = await AxisMedia.mount(layer, media, { autoplay: false }).catch(() => null);
        if (!mount || ntpMediaEntries.get(key) !== entry) {
            if (mount) mount.destroy();
            if (ntpMediaEntries.get(key) === entry) ntpMediaEntries.delete(key);
            if (!mount) ntpFailedMedia.add(key);
            return null;
        }
        entry.mount = mount;
        mount.element.style.visibility = key === ntpShownKey ? "visible" : "hidden";
        const ok = await AxisMedia.whenReady(mount);
        if (!ok || ntpMediaEntries.get(key) !== entry) {
            mount.destroy();
            if (ntpMediaEntries.get(key) === entry) ntpMediaEntries.delete(key);
            if (!ok) ntpFailedMedia.add(key);
            return null;
        }
        entry.ready = true;
        const el = mount.element;
        const remember = () => {
            AxisMedia.rememberTint(media.id, el);
            if (ntpShownKey === key) saveNtpFirstPaint(AxisMedia.tint(media.id));
        };
        if (el.tagName === "VIDEO" && el.readyState < 2) el.addEventListener("loadeddata", remember, { once: true });
        else remember();
        // Keep the last couple; never the one on screen
        for (const [k, e] of ntpMediaEntries) {
            if (ntpMediaEntries.size <= NTP_MEDIA_KEEP) break;
            if (k === ntpShownKey || k === key || !e.ready) continue;
            e.mount?.destroy();
            ntpMediaEntries.delete(k);
        }
        return entry;
    })();
    ntpMediaEntries.set(key, entry);
    return entry.promise;
}

document.addEventListener("visibilitychange", updateNtpPlayback);

function saveNtpFirstPaint(colour) {
    try {
        if (colour && /^#[0-9a-f]{6}$/i.test(colour) && localStorage.getItem("ntpFirstPaint") !== colour) {
            localStorage.setItem("ntpFirstPaint", colour);
        }
    } catch { }
}

// Paints the whole background in one go
function paintNtpBackground(look, media) {
    ntpPainted = true;
    const key = media ? ntpMediaKeyOf(media) : null;
    const entry = key ? ntpMediaEntries.get(key) : null;
    const ready = Boolean(entry && entry.ready && entry.mount);

    let bg = look.bg;
    let img = look.img;
    if (media && !ready) {
        // Not ready yet: the picture's own colour, not the colour theme
        const tint = AxisMedia.tint(media.id);
        if (tint) {
            bg = tint;
            img = "none";
        }
    }
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundImage = img;
    document.documentElement.classList.toggle("ntp-has-media", Boolean(media));
    // The next new tab's very first frame (newtab-first-paint.js): for a
    // picture, its own colour rather than the colour theme under it
    saveNtpFirstPaint(media ? AxisMedia.tint(media.id) : bg);
    document.documentElement.classList.toggle("ntp-light", media ? Boolean(media.isLight) : look.light);
    showNtpMediaEntry(ready ? entry : null);
}

function applyNtpTheme() {
    const space = getActiveSpace();
    const spaceConfig = activeSpaceConfig();
    const ntp = AxisNtpTheme.read();

    let look;
    let font;
    let media = null;

    if (ntp.mode === "own") {
        const own = ntp.own;
        look = colourBackground(own);
        font = own.font;
        if (own.media && own.media.enabled) media = own.media;
    } else {
        look = colourBackground(spaceConfig);
        font = spaceConfig.font;
        const spaceMedia = activeSpaceMedia();
        if (spaceMedia && ntp.matchMedia) {
            // Same file as the sidebar, with the new tab's own area (or centred if not picked yet)
            const saved = ntp.matchCrops[spaceMedia.id];
            media = {
                ...spaceMedia,
                crop: saved ? saved.crop : null,
                isLight: saved ? saved.isLight : spaceMedia.isLight
            };
        }
    }

    document.documentElement.style.setProperty("--ntp-font", FONT_MAP[font] || FONT_MAP.default);

    const nameEl = document.getElementById("ntp-space-name");
    if (nameEl) nameEl.textContent = space ? space.name : "";

    updateThemePanel(ntp, spaceConfig);

    // Background: straight away, unless it's a picture that isn't ready yet
    const token = ++ntpThemeToken;
    if (!media) return paintNtpBackground(look, null);
    const key = ntpMediaKeyOf(media);
    if (ntpFailedMedia.has(key)) return paintNtpBackground(look, null); // file can't be opened
    if (ntpMediaEntries.get(key)?.ready) return paintNtpBackground(look, media);

    // First paint of this page: the picture's colour (or still) right away
    if (!ntpPainted) paintNtpBackground(look, media);
    let settled = false;
    loadNtpMedia(media, key).then((loaded) => {
        settled = true;
        if (token !== ntpThemeToken) return; // changed again meanwhile
        paintNtpBackground(look, loaded ? media : null);
    });
    // Slow file: show its placeholder after a moment rather than the old look
    setTimeout(() => {
        if (!settled && token === ntpThemeToken) paintNtpBackground(look, media);
    }, NTP_PICTURE_WAIT_MS);
}

// ---------------------------------------------------------
// Clock
// ---------------------------------------------------------
function updateClock() {
    const now = new Date();
    document.getElementById("ntp-clock").textContent =
        now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    document.getElementById("ntp-date").textContent =
        now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function startClock() {
    updateClock();
    // Tick exactly on each new minute
    setTimeout(() => {
        updateClock();
        setInterval(updateClock, 60 * 1000);
    }, (60 - new Date().getSeconds()) * 1000 + 50);
}

// ---------------------------------------------------------
// Search box -> Axis command bar (handled by content.js on this page)
// ---------------------------------------------------------
function openCommandBar(initialQuery = "") {
    window.postMessage({ type: "OPEN_COMMAND_BAR", initialQuery }, location.origin);
}

document.getElementById("ntp-search").addEventListener("click", () => openCommandBar());

// Opened by the command palette shortcut from a page Axis can't run on
if (location.hash === "#search") {
    history.replaceState(null, "", location.pathname);
    window.addEventListener("load", () => setTimeout(() => openCommandBar(), 50), { once: true });
}

// Search engine button: opens Chrome's own search engine settings next to this tab.
// (Chrome Web Store rules don't allow a new tab page to switch engines itself;
// Axis searches with whatever is chosen there.)
document.getElementById("ntp-engine-btn").addEventListener("click", () => {
    chrome.tabs.getCurrent((tab) => {
        chrome.tabs.create({
            url: "chrome://settings/searchEngines",
            active: true,
            ...(tab ? { index: tab.index + 1, openerTabId: tab.id } : {})
        });
    });
});

// After clicking anywhere on the page, just start typing to search
document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    if (e.key.length === 1 && e.key !== " ") {
        e.preventDefault();
        openCommandBar(e.key);
    }
});

// Re-theme live when you switch spaces, edit the sidebar theme, or save an image/video
window.addEventListener("storage", (e) => {
    if (e.key === "spaces" || e.key === "activeSpaceId" || e.key === "ntpTheme") applyNtpTheme();
});


// =========================================================
// THEME PANEL (bottom-left button)
// =========================================================
const themeBtn = document.getElementById("ntp-theme-btn");
const themePanel = document.getElementById("ntp-theme-panel");
const matchOption = document.getElementById("ntp-opt-match");
const matchSwatch = document.getElementById("ntp-match-swatch");
const matchSub = document.getElementById("ntp-match-sub");
const matchAdjust = document.getElementById("ntp-match-adjust");
const editorFrame = document.getElementById("ntp-editor-frame");

let swatchKey = null;
let swatchMount = null;

function setPanelOpen(open) {
    // The theme palette is the sidebar's theme panel, editing the new tab's own theme.
    // Load it the first time the panel opens.
    if (open && !editorFrame.getAttribute("src")) {
        editorFrame.src = "theme-editor.html?target=ntp";
    }
    themePanel.hidden = !open;
    themeBtn.setAttribute("aria-expanded", String(open));
}

// "Different for each space": the switch, and which space you're editing
const perSpaceSwitch = document.getElementById("ntp-per-space");
const scopeSub = document.getElementById("ntp-scope-sub");
const scopeReset = document.getElementById("ntp-scope-reset");

function updateScopeRow(ntp) {
    const space = getActiveSpace();
    const name = space ? space.name : "this space";
    perSpaceSwitch.setAttribute("aria-checked", String(ntp.perSpace));
    if (!ntp.perSpace) {
        scopeSub.textContent = "Different new tab theme for different spaces";
    } else {
        scopeSub.textContent = ntp.customised
            ? `Editing the theme for “${name}”`
            : `“${name}” uses the shared theme until you change it`;
    }
    scopeReset.hidden = !(ntp.perSpace && ntp.customised);
}

perSpaceSwitch.addEventListener("click", () => {
    const on = perSpaceSwitch.getAttribute("aria-checked") !== "true";
    AxisNtpTheme.setPerSpace(on);
    applyNtpTheme();
});

scopeReset.addEventListener("click", () => {
    const space = getActiveSpace();
    if (space) AxisNtpTheme.resetSpace(space.id);
    applyNtpTheme();
});

async function updateThemePanel(ntp, spaceConfig) {
    updateScopeRow(ntp);
    const matching = ntp.mode !== "own";
    const spaceMedia = spaceConfig.media && spaceConfig.media.enabled ? spaceConfig.media : null;
    const kind = spaceMedia ? (spaceMedia.kind === "video" ? "video" : "image") : null;

    matchOption.classList.toggle("active", matching);
    matchSub.textContent = spaceMedia
        ? `Uses your space's ${kind}` + (matching && !ntp.matchCrops[spaceMedia.id] && ntp.matchMedia ? " (centred)" : "")
        : "Follows your current space's colours";
    matchAdjust.hidden = !(matching && spaceMedia && ntp.matchMedia);
    matchAdjust.textContent = `Adjust area of the ${kind}`;

    // Swatch: the space's picture (in the new tab's area) or its colours
    const look = colourBackground(spaceConfig);
    matchSwatch.style.backgroundColor = look.bg;
    matchSwatch.style.backgroundImage = look.img;
    const saved = spaceMedia ? ntp.matchCrops[spaceMedia.id] : null;
    const key = spaceMedia ? spaceMedia.id + "|" + JSON.stringify(saved ? saved.crop : null) : null;
    if (key !== swatchKey) {
        swatchKey = key;
        if (swatchMount) swatchMount.destroy();
        swatchMount = null;
        if (spaceMedia) {
            swatchMount = await AxisMedia.mount(matchSwatch, { ...spaceMedia, crop: saved ? saved.crop : null }, { autoplay: false })
                .catch(() => null);
        }
    }
}

function openNtpCropper(mediaId, target) {
    // content.js (also running on this page) shows the area selector as an overlay
    const spaceId = AxisNtpTheme.read().scope || "";
    window.postMessage({ type: "OPEN_MEDIA_CROPPER", mediaId, target, spaceId, fresh: false }, location.origin);
}

themeBtn.addEventListener("click", () => setPanelOpen(themePanel.hidden));

document.addEventListener("mousedown", (e) => {
    if (!themePanel.hidden && !themePanel.contains(e.target) && !themeBtn.contains(e.target)) setPanelOpen(false);
});

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !themePanel.hidden) {
        setPanelOpen(false);
        themeBtn.focus();
    }
});

// "Match sidebar": colours always; if the space has an image/video, choose
// which part of it shows on the new tab (the new tab is a different shape).
matchOption.addEventListener("click", () => {
    const ntp = AxisNtpTheme.read();
    ntp.mode = "match";
    const spaceMedia = activeSpaceMedia();
    if (spaceMedia && ntp.matchCrops[spaceMedia.id]) {
        ntp.matchMedia = true;
        writeNtpTheme(ntp);
    } else {
        writeNtpTheme(ntp);
        if (spaceMedia) openNtpCropper(spaceMedia.id, "ntp-match");
    }
});

matchAdjust.addEventListener("click", () => {
    const spaceMedia = activeSpaceMedia();
    if (spaceMedia) openNtpCropper(spaceMedia.id, "ntp-match");
});

// =========================================================
// FIRST-RUN IMPORT TIP
// Shown only while Axis is still empty (one space, no pins, no Favorites),
// and never again once hidden or used.
// =========================================================
const importHint = document.getElementById("ntp-import-hint");

function readCount(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        return Array.isArray(value) ? value.length : 0;
    } catch {
        return 0;
    }
}

function updateImportHint() {
    const fresh = readCount("spaces") <= 1 && readCount("pins") === 0 && readCount("favorites") === 0;
    importHint.hidden = !fresh || localStorage.getItem("importHintDismissed") === "1";
}

document.getElementById("ntp-import-dismiss").addEventListener("click", () => {
    localStorage.setItem("importHintDismissed", "1");
    importHint.hidden = true;
});
document.getElementById("ntp-import-link").addEventListener("click", () => {
    localStorage.setItem("importHintDismissed", "1");
});
window.addEventListener("storage", (e) => {
    if (e.key === "spaces" || e.key === "pins" || e.key === "favorites") updateImportHint();
});

applyNtpTheme();
startClock();
updateImportHint();
// Tidy up image/video files nothing uses any more, once the page is idle
if (window.requestIdleCallback) {
    window.requestIdleCallback(() => AxisMedia.cleanupUnused(), { timeout: 5000 });
} else {
    setTimeout(() => AxisMedia.cleanupUnused(), 3000);
}
