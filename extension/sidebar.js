// =========================================================
// 1. STATE & STORAGE MANAGEMENT
// =========================================================
let isCreatingSpace = false;
// Declared here because the first render happens before the rest of this file has run
const iconsAsked = new Set();
const ICON_LISTS = ["pins", "favorites"];
let swipeGestureActive = false;
let swipeDebounceTimer = null;

// Links between a pin and the live tab that was opened from it (pin.id -> tab.id).
// Stored in chrome.storage.session so EVERY sidebar instance (one per web page, plus
// the side panel) sees the same links. The old sessionStorage version was separate
// per tab, so each page's sidebar disagreed about which tab belonged to which pin.
// Each link is its own key ("pinTab:<pinId>"), so two sidebars writing at the same
// time can't overwrite each other's links. Links are cleared when the browser closes,
// and background.js removes them when their tab closes.
const PIN_TAB_PREFIX = "pinTab:";

async function getPinToTabMap() {
    try {
        const all = await chrome.storage.session.get(null);
        const map = new Map();
        for (const [key, tabId] of Object.entries(all)) {
            if (key.startsWith(PIN_TAB_PREFIX)) {
                map.set(key.slice(PIN_TAB_PREFIX.length), Number(tabId));
            }
        }
        return map;
    } catch {
        return new Map();
    }
}

function linkPinToTab(pinId, tabId) {
    return chrome.storage.session.set({ [PIN_TAB_PREFIX + pinId]: tabId }).catch(() => { });
}

function unlinkPin(pinId) {
    return chrome.storage.session.remove(PIN_TAB_PREFIX + pinId).catch(() => { });
}

// Comparable forms of a URL for matching open tabs to pins.
//   exact: same page including the query string (trailing slash and #hash ignored)
//   path:  same page ignoring the query string
// Deliberately no "same domain" level: that made every Google tab count as your
// Google pin, and two pins on one site fight over the same tab.
function urlMatchKeys(rawUrl) {
    try {
        const u = new URL(rawUrl);
        const path = u.pathname.replace(/\/+$/, "") || "/";
        return { exact: u.origin + path + u.search, path: u.origin + path };
    } catch {
        return null;
    }
}

function getSafeSpaces() {
    let spaces = [];
    try {
        const raw = localStorage.getItem("spaces");
        if (raw) spaces = JSON.parse(raw);
    } catch (e) {
        console.error("Error reading spaces from storage:", e);
    }

    // Fully seeded initial space with default nodes and colors
    if (!Array.isArray(spaces) || spaces.length === 0) {
        spaces = [
            {
                id: "space-1",
                name: "Space 1",
                themeConfig: {
                    theme: "custom",
                    font: "default",
                    colors: ["#101a14", "#1f8a55", "#0b130e"],
                    customColors: ["#101a14", "#1f8a55", "#0b130e"],
                    nodes: [
                        { x: 30, y: 30, color: "#101a14" },
                        { x: 70, y: 30, color: "#1f8a55" },
                        { x: 50, y: 70, color: "#0b130e" }
                    ]
                }
            }
        ];
        localStorage.setItem("spaces", JSON.stringify(spaces));
        localStorage.setItem("activeSpaceId", "space-1");
    }

    return spaces;
}

function getActiveSpaceId() {
    let activeId = localStorage.getItem("activeSpaceId");
    const spaces = getSafeSpaces();
    
    // If activeId is invalid or deleted, point directly to the first space
    if (!activeId || !spaces.some(s => String(s.id) === String(activeId))) {
        activeId = String(spaces[0].id);
        localStorage.setItem("activeSpaceId", activeId);
    }
    return activeId;
}

function getSafePins() {
    let pins = [];
    try {
        pins = JSON.parse(localStorage.getItem("pins")) || [];
    } catch (e) {
        pins = [];
    }
    const seen = new Set();
    const uniquePins = [];
    for (const p of pins) {
        const key = `${p.spaceId}_${p.url}`;
        if (!seen.has(key)) {
            seen.add(key);
            uniquePins.push(p);
        }
    }
    if (uniquePins.length !== pins.length) {
        localStorage.setItem("pins", JSON.stringify(uniquePins));
    }
    return uniquePins;
}

// Automatically extract a clean, concise name for pinned tabs (like Arc)
function cleanPinnedTitle(rawTitle, rawUrl = "") {
    if (!rawTitle || !rawTitle.trim()) {
        if (rawUrl) {
            try {
                const domain = new URL(rawUrl).hostname.replace(/^www\./, "");
                const brand = domain.split(".")[0];
                return brand.charAt(0).toUpperCase() + brand.slice(1);
            } catch (e) { }
        }
        return "Pinned Tab";
    }

    let t = rawTitle.trim();

    // 1. Remove search engine tags & common prefixes
    t = t.replace(/\s*-\s*Google Search$/i, "");
    t = t.replace(/^(Official Website|Welcome to|Home of)\s*[-|–—:]*\s*/i, "");

    // 2. Split on common website delimiters: " | ", " - ", " — ", " – ", " : ", " • ", " / "
    const parts = t.split(/(?:\s+[\-\|–—•·/»«]\s+)|(?:\s*:\s+)/).map(p => p.trim()).filter(Boolean);

    if (parts.length > 1) {
        const first = parts[0];
        const last = parts[parts.length - 1];

        // If the first part is a short, concise name (e.g. "ToxicGame", "UHDMovies", "Perplexity AI")
        if (first.length >= 2 && first.length <= 26) {
            t = first;
        }
        // If the first part is a long headline but the last part is the site brand (e.g. "Article title... | YouTube")
        else if (last.length >= 2 && last.length <= 20 && !/^(home|login|official|download|watch|page)/i.test(last)) {
            t = last;
        } else {
            t = first;
        }
    }

    // 3. Remove trailing redundant words
    t = t.replace(/\s+(Official Site|Website|Online|Free Download)$/i, "").trim();

    // 4. Cap max length cleanly at word boundary (~26 chars)
    if (t.length > 26) {
        const truncated = t.slice(0, 24).trim();
        const lastSpace = truncated.lastIndexOf(" ");
        t = (lastSpace > 10 ? truncated.slice(0, lastSpace) : truncated) + "...";
    }

    return t;
}

// Calculates relative luminance to pick high-contrast text and UI colors
function isColorLight(hexColor) {
    if (!hexColor || typeof hexColor !== "string") return false;
    let hex = hexColor.trim().replace(/^#/, "");
    if (hex.length === 3) {
        hex = hex.split("").map(c => c + c).join("");
    }
    if (hex.length < 6) return false;

    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;

    // Standard WCAG perceived luminance formula
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance > 0.58; // > 0.58 indicates a light background
}

function colorLuminance(hexColor) {
    if (!hexColor || typeof hexColor !== "string") return null;
    let hex = hexColor.trim().replace(/^#/, "");
    if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
    if (!/^[0-9a-f]{6}/i.test(hex)) return null; // e.g. "transparent"
    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Weighted brightness of a custom theme: base colour counts most, then the
// top-left glow (behind the title), then the bottom-right glow.
function isThemeLight([base, glow, secondary]) {
    const parts = [[base, 0.5], [glow, 0.35], [secondary, 0.15]]
        .map(([color, weight]) => [colorLuminance(color), weight])
        .filter(([lum]) => lum !== null);
    if (parts.length === 0) return false;
    const totalWeight = parts.reduce((sum, [, w]) => sum + w, 0);
    const luminance = parts.reduce((sum, [lum, w]) => sum + lum * w, 0) / totalWeight;
    return luminance > 0.58;
}

// =========================================================
// 2. THEME ENGINE: DUAL SUPPORT FOR PRESETS & CUSTOM MESH
// =========================================================
// Switching to a space with an image/video theme waits (briefly) for its
// picture, keeping what's on screen until then, so the sidebar changes in one
// step: no flash of the space's old colour theme, and never see-through.
let themeToken = 0;
let themePainted = false;
const PICTURE_WAIT_MS = 500;

function applyThemeForActiveSpace() {
    const spaces = getSafeSpaces();
    const activeId = getActiveSpaceId();
    const currentSpace = spaces.find(s => String(s.id) === activeId) || spaces[0];
    const config = currentSpace.themeConfig || { theme: "default", font: "default" };
    const media = config.media && config.media.enabled ? config.media : null;
    const token = ++themeToken;

    if (!media) return paintSidebarTheme(config, null);

    const key = sidebarMediaKeyOf(media);
    // Its file couldn't be opened: show the colour theme (no retry loop)
    if (failedSidebarMedia.has(key)) return paintSidebarTheme(config, null);
    const entry = sidebarMediaEntries.get(key);
    if (entry && entry.ready) return paintSidebarTheme(config, media);

    // Off screen, or the very first paint: show the placeholder now; the
    // picture replaces it as soon as it's ready
    if (!sidebarVisible || !themePainted) {
        paintSidebarTheme(config, media);
        if (!sidebarVisible) return;
    }

    // On screen: keep the current look until the picture is ready (or, if
    // it's slow, show its placeholder after a moment)
    let settled = false;
    loadSidebarMediaEntry(media, key).then((loaded) => {
        settled = true;
        if (token !== themeToken) return; // switched again meanwhile
        paintSidebarTheme(config, loaded ? media : null);
    });
    setTimeout(() => {
        if (settled || token !== themeToken) return;
        paintSidebarTheme(config, media);
    }, PICTURE_WAIT_MS);
}

function paintSidebarTheme(config, media) {
    const aside = document.querySelector(".sidebar");
    if (!aside) return;
    themePainted = true;

    const key = media ? sidebarMediaKeyOf(media) : null;
    const entry = key ? sidebarMediaEntries.get(key) : null;
    const ready = Boolean(entry && entry.ready && entry.mount);

    // Changing to or from a picture never fades: a fade passes through a
    // see-through background, which flashes the web page behind (white)
    if (aside.classList.contains("has-media") !== Boolean(media) || aside.classList.contains("media-ready") !== ready) {
        aside.classList.add("axis-instant-bg");
        requestAnimationFrame(() => requestAnimationFrame(() => aside.classList.remove("axis-instant-bg")));
    }

    // 1. Sync font
    const fontMap = {
        "default": "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        "sf-pro": '-apple-system, BlinkMacSystemFont, "SF Pro", "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif',
        "serif": "Georgia, 'Times New Roman', serif",
        "monospace": "'Courier New', Courier, monospace",
        "cursive": "'Comic Sans MS', cursive, sans-serif"
    };
    document.documentElement.style.setProperty("--app-font", fontMap[config.font] || fontMap["default"]);

    // 2. CRITICAL: Set data-theme on BOTH :root (html) and aside so preset CSS rules match
    const themeName = config.theme || "default";
    document.documentElement.dataset.theme = themeName;
    document.body.dataset.theme = themeName;
    aside.dataset.theme = themeName;

    // 3. Clear all inline background overrides
    aside.style.removeProperty("background");
    aside.style.removeProperty("background-color");
    aside.style.removeProperty("background-image");
    aside.style.removeProperty("--space-bg");
    aside.style.removeProperty("--space-color-1");
    aside.style.removeProperty("--space-color-2");
    aside.style.removeProperty("--space-color-3");
    aside.style.removeProperty("--sidebar-background");
    aside.style.removeProperty("--sidebar-gradient");

    let isLight = false;

    // 4. Custom Mesh Mode
    if (themeName === "custom") {
        const colors = config.customColors || config.colors || ["#0b130e"];
        const baseBg = colors[0] || "#0b130e";
        const glowColor = colors[1] || colors[0] || "#1b633e";
        const secondaryGlow = colors[2] || "transparent";

        // Judge brightness from all the colours you actually see, not just the base:
        // a dark base with a bright yellow glow still makes the top of the sidebar bright.
        isLight = isThemeLight([baseBg, glowColor, secondaryGlow]);

        // Colours 2 and 3 glow from where you placed them on the theme board
        const cardGradient = AxisLights.gradient([baseBg, glowColor, secondaryGlow], AxisLights.read(config));

        aside.style.setProperty("--sidebar-background", baseBg);
        aside.style.setProperty("--sidebar-gradient", cardGradient);
        aside.style.backgroundColor = baseBg;
        aside.style.backgroundImage = cardGradient;
    }
    // 5. Preset Mode (Ocean, Sunset, Forest Mint, Cyber Neon, Default)
    else {
        // Preset contrast detection
        isLight = themeName === "light" || themeName === "sunset-light";
    }

    // 5b. Image / video theme (this space's sidebar only, never the new tab page).
    if (media) {
        isLight = Boolean(media.isLight);
        // Until the picture is ready, fill with its own average colour (once
        // it's been seen) rather than the space's old colour theme
        const tint = !ready && AxisMedia.tint(media.id);
        if (tint) {
            aside.style.setProperty("--sidebar-background", tint);
            aside.style.setProperty("--sidebar-gradient", "none");
            aside.style.backgroundColor = tint;
            aside.style.backgroundImage = "none";
        }
    }
    aside.classList.toggle("has-media", Boolean(media));
    aside.classList.toggle("media-ready", ready);
    showSidebarMediaEntry(ready ? entry : null);
    sidebarMediaPending = media && !ready && !sidebarVisible ? media : null;

    // 6. Contrast Adaptation
    if (isLight) {
        aside.classList.add("theme-light");
        aside.classList.remove("theme-dark");
        aside.style.setProperty("--text-color", "#18181b");
    } else {
        aside.classList.add("theme-dark");
        aside.classList.remove("theme-light");
        aside.style.setProperty("--text-color", "#ffffff");
    }
}

// =========================================================
// 2b. IMAGE / VIDEO THEME LAYER
// ---------------------------------------------------------
// Every tab has its own copy of this sidebar, so a picture is only loaded the
// first time this copy is actually shown, and videos only play while visible
// (content.js tells us with AXIS_SIDEBAR_VISIBILITY). In Chrome's side panel
// there's no parent page, so it's always treated as visible.
// The last few pictures stay loaded (hidden), so switching back and forth
// between spaces is instant.
// =========================================================
let sidebarVisible = window.parent === window;
let sidebarMediaPending = null;
let shownSidebarMediaKey = null;
const sidebarMediaEntries = new Map(); // key -> { key, media, mount, ready, promise } (oldest first)
const failedSidebarMedia = new Set(); // pictures whose file couldn't be opened
const SIDEBAR_MEDIA_KEEP = 3;

function sidebarMediaKeyOf(media) {
    return media.id + "|" + JSON.stringify(media.crop || {});
}

function updateSidebarMediaPlayback() {
    const playing = sidebarVisible && document.visibilityState === "visible";
    sidebarMediaEntries.forEach(entry => {
        if (entry.mount) entry.mount.setPlaying(playing && entry.key === shownSidebarMediaKey);
    });
}

function showSidebarMediaEntry(entry) {
    shownSidebarMediaKey = entry ? entry.key : null;
    sidebarMediaEntries.forEach(e => {
        if (e.mount) e.mount.element.style.visibility = e === entry ? "visible" : "hidden";
    });
    updateSidebarMediaPlayback();
}

// Loads a picture into the (hidden) layer; resolves once it can be shown
function loadSidebarMediaEntry(media, key) {
    const existing = sidebarMediaEntries.get(key);
    if (existing) {
        sidebarMediaEntries.delete(key); // most recently used goes last
        sidebarMediaEntries.set(key, existing);
        return existing.promise;
    }
    const entry = { key, media, mount: null, ready: false, promise: null };
    entry.promise = (async () => {
        const box = document.getElementById("sidebar-media");
        if (!box || typeof AxisMedia === "undefined") return null;
        const mount = await AxisMedia.mount(box, media, { autoplay: false }).catch(() => null);
        if (!mount || sidebarMediaEntries.get(key) !== entry) {
            if (mount) mount.destroy();
            if (sidebarMediaEntries.get(key) === entry) sidebarMediaEntries.delete(key);
            if (!mount) failedSidebarMedia.add(key);
            return null;
        }
        entry.mount = mount;
        mount.element.style.visibility = key === shownSidebarMediaKey ? "visible" : "hidden";
        const ok = await AxisMedia.whenReady(mount);
        if (!ok || sidebarMediaEntries.get(key) !== entry) {
            mount.destroy();
            if (sidebarMediaEntries.get(key) === entry) sidebarMediaEntries.delete(key);
            if (!ok) failedSidebarMedia.add(key);
            return null;
        }
        entry.ready = true;
        rememberMediaTintWhenDrawn(media.id, mount.element);
        trimSidebarMediaEntries();
        return entry;
    })();
    sidebarMediaEntries.set(key, entry);
    return entry.promise;
}

// Keep the last few pictures; never the one on screen
function trimSidebarMediaEntries() {
    for (const [key, entry] of sidebarMediaEntries) {
        if (sidebarMediaEntries.size <= SIDEBAR_MEDIA_KEEP) break;
        if (key === shownSidebarMediaKey || !entry.ready) continue;
        entry.mount?.destroy();
        sidebarMediaEntries.delete(key);
    }
}

// A picture's average colour: the placeholder while it loads next time
// (a video that's showing its still has no frame yet: wait for one)
function rememberMediaTintWhenDrawn(id, el) {
    if (el.tagName === "VIDEO" && el.readyState < 2) {
        el.addEventListener("loadeddata", () => AxisMedia.rememberTint(id, el), { once: true });
    } else {
        AxisMedia.rememberTint(id, el);
    }
}

// =========================================================
// KEYBOARD: next/previous space shortcuts and Esc
// =========================================================
function stepSpace(step) {
    if (isCreatingSpace) return;
    const spaces = getSafeSpaces();
    if (spaces.length < 2) return;
    const index = Math.max(0, spaces.findIndex(s => String(s.id) === getActiveSpaceId()));
    const next = (index + step + spaces.length) % spaces.length;
    switchToSpace(spaces[next].id, true);
}

window.addEventListener("message", (e) => {
    if (window.axisFromParent(e) && e.data?.type === "AXIS_SPACE_STEP") {
        stepSpace(e.data.step > 0 ? 1 : -1);
    }
});

// Chrome's side panel has no page around it, so the shortcut comes straight here
chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.action === "AXIS_SPACE_STEP_PANEL" && window.parent === window) {
        stepSpace(msg.step > 0 ? 1 : -1);
    }
});

document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || window.parent === window) return;
    if (document.activeElement && (document.activeElement.isContentEditable || /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName))) return;
    window.parent.postMessage({ type: "AXIS_SIDEBAR_ESCAPE" }, "*");
});

window.addEventListener("message", (e) => {
    if (!window.axisFromParent(e) || e.data?.type !== "AXIS_SIDEBAR_VISIBILITY") return;
    sidebarVisible = Boolean(e.data.visible);
    if (sidebarVisible && mediaRefreshPending) scheduleMediaRefresh(0);
    if (sidebarVisible && sidebarMediaPending) {
        // Now on screen: load this space's picture (the placeholder shows meanwhile)
        sidebarMediaPending = null;
        applyThemeForActiveSpace();
    }
    updateSidebarMediaPlayback();
});

document.addEventListener("visibilitychange", updateSidebarMediaPlayback);

// =========================================================
// MEDIA CONTROLS: tabs playing sound, at the bottom of the sidebar
// (only fetched while this sidebar is on screen)
// =========================================================
let mediaRefreshTimer = null;
let mediaRefreshPending = false;

const MEDIA_ICONS = {
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4" height="15" rx="1.2"/><rect x="14" y="4.5" width="4" height="15" rx="1.2"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z"/></svg>',
    sound: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
    muted: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};

function scheduleMediaRefresh(delay = 150) {
    clearTimeout(mediaRefreshTimer);
    mediaRefreshTimer = setTimeout(refreshMediaDock, delay);
}

function mediaButton(act, icon, label) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "media-btn";
    btn.dataset.act = act;
    btn.innerHTML = icon;
    btn.title = label;
    btn.setAttribute("aria-label", label);
    return btn;
}

async function refreshMediaDock() {
    const dock = document.getElementById("media-dock");
    if (!dock) return;
    if (!sidebarVisible) {
        mediaRefreshPending = true;
        return;
    }
    mediaRefreshPending = false;

    let tabs = [];
    try {
        ({ tabs = [] } = await chrome.runtime.sendMessage({ action: "MEDIA_LIST" }) || {});
    } catch {
        tabs = [];
    }
    let activeId = null;
    try {
        const [current] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        activeId = current?.id ?? null;
    } catch { }
    tabs = tabs.filter(t => t.tabId !== activeId).slice(0, 3);

    dock.innerHTML = "";
    dock.hidden = tabs.length === 0;
    for (const t of tabs) {
        const card = document.createElement("div");
        card.className = "media-card" + (t.playing ? " is-playing" : " is-paused");
        card.dataset.tabId = t.tabId;
        card.title = "Go to this tab";

        const art = document.createElement("img");
        art.className = "media-art" + (t.artwork ? " is-artwork" : "");
        art.alt = "";
        art.src = t.artwork || t.favIconUrl || localFaviconUrl(t.url, 32);
        art.onerror = () => {
            art.onerror = null;
            art.classList.remove("is-artwork");
            art.src = localFaviconUrl(t.url, 32);
        };

        const text = document.createElement("div");
        text.className = "media-text";
        const title = document.createElement("div");
        title.className = "media-title";
        title.textContent = t.title || "Playing";
        const sub = document.createElement("div");
        sub.className = "media-sub";
        sub.textContent = t.playing ? t.subtitle : `Paused · ${t.subtitle}`;
        text.append(title, sub);

        const toggle = mediaButton("toggle", t.playing ? MEDIA_ICONS.pause : MEDIA_ICONS.play, t.playing ? "Pause" : "Play");
        const second = t.playing
            ? mediaButton("mute", t.muted ? MEDIA_ICONS.muted : MEDIA_ICONS.sound, t.muted ? "Unmute" : "Mute")
            : mediaButton("dismiss", MEDIA_ICONS.close, "Hide");

        card.append(art, text, toggle, second);
        card.addEventListener("click", async (e) => {
            const act = e.target.closest(".media-btn")?.dataset.act;
            const action = { toggle: "MEDIA_TOGGLE", mute: "MEDIA_MUTE", dismiss: "MEDIA_DISMISS" }[act] || "MEDIA_SHOW_TAB";
            await chrome.runtime.sendMessage({ action, tabId: t.tabId }).catch(() => { });
            scheduleMediaRefresh(action === "MEDIA_TOGGLE" ? 350 : 50);
        });
        dock.appendChild(card);
    }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if ("audible" in changeInfo || changeInfo.mutedInfo || (changeInfo.title && tab?.audible)) scheduleMediaRefresh();
});
chrome.tabs.onRemoved.addListener(() => scheduleMediaRefresh());
chrome.tabs.onActivated.addListener(() => scheduleMediaRefresh());
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.mediaPausedTabs) scheduleMediaRefresh();
});
scheduleMediaRefresh(300);

// =========================================================
// 3. CONTINUOUS MULTI-PANE CAROUSEL ENGINE (FIXED & COMPLETE)
// =========================================================
let currentSpaceIndex = 0;
let isSwipeThrottled = false;
let wheelSwipeTimeout = null;

// =========================================================
// FAVORITES: tiles at the top that are the same in EVERY space (like Arc)
// ---------------------------------------------------------
// Stored in localStorage "favorites" as [{ id, name, url, favIconUrl }].
// They link to live tabs exactly like pins do (chrome.storage.session
// "pinTab:<id>" keys), so a favourite's tab never shows up in any space's list.
// =========================================================
let lastPinToTab = new Map(); // pin/favorite id -> tab id from the latest render

function getFavorites() {
    let favs = [];
    try {
        favs = JSON.parse(localStorage.getItem("favorites")) || [];
    } catch {
        favs = [];
    }
    if (!Array.isArray(favs)) return [];
    const seen = new Set();
    return favs.filter(f => f && f.id && f.url && !seen.has(f.url) && seen.add(f.url));
}

function saveFavorites(favs) {
    localStorage.setItem("favorites", JSON.stringify(favs));
}

function removePinById(pinId) {
    const pins = (JSON.parse(localStorage.getItem("pins")) || []).filter(p => String(p.id) !== String(pinId));
    localStorage.setItem("pins", JSON.stringify(pins));
}

function localFaviconUrl(pageUrl, size = 32) {
    return `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pageUrl || "about:blank")}&size=${size}`;
}

// Re-reads the latest map so we don't overwrite changes made by the background
async function assignTabToSpace(tabId, spaceId) {
    const { tabSpaceMap = {} } = await chrome.storage.local.get({ tabSpaceMap: {} });
    tabSpaceMap[tabId] = spaceId;
    await chrome.storage.local.set({ tabSpaceMap });
}

// A web page can put any text it likes into a drag, so Axis only accepts drags it
// started itself: each one carries a one-off code kept in Axis's own storage
const DRAG_CODE_KEY = "axisDragCode";

function setDragPayload(e, data) {
    const code = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join("");
    localStorage.setItem(DRAG_CODE_KEY, code);
    const payload = JSON.stringify({ ...data, axisDrag: code });
    e.dataTransfer.setData("application/json", payload);
    e.dataTransfer.setData("text/plain", payload);
    e.currentTarget.addEventListener("dragend", () => localStorage.removeItem(DRAG_CODE_KEY), { once: true });
}

function readDragPayload(e) {
    try {
        const data = JSON.parse(e.dataTransfer.getData("application/json") || e.dataTransfer.getData("text/plain"));
        if (!data?.axisDrag || data.axisDrag !== localStorage.getItem(DRAG_CODE_KEY)) return null;
        setTimeout(() => localStorage.removeItem(DRAG_CODE_KEY)); // one drop per drag
        return data;
    } catch {
        return null;
    }
}

function renderFavorites(favorites, pinToTab, openTabs, activeBrowserTab) {
    const grid = document.getElementById("favorites-grid");
    if (!grid) return;

    grid.replaceChildren();
    grid.classList.toggle("is-empty", favorites.length === 0);

    if (favorites.length === 0) {
        const hint = document.createElement("div");
        hint.className = "favorites-empty-hint";
        hint.textContent = "Drag a tab here to keep it in every space";
        grid.appendChild(hint);
        return;
    }

    let faviconsChanged = false;

    favorites.forEach(fav => {
        const tabId = pinToTab.get(String(fav.id));
        const tab = tabId ? openTabs.find(t => t.id === tabId) : null;
        const isOpen = Boolean(tab);
        const isActive = Boolean(tab && activeBrowserTab && tab.id === activeBrowserTab.id);

        // Remember the real favicon once the tab has loaded it
        if (tab && tab.favIconUrl && tab.favIconUrl !== fav.favIconUrl) {
            fav.favIconUrl = tab.favIconUrl;
            faviconsChanged = true;
        }

        const tile = document.createElement("div");
        tile.className = "fav-tile " + (isActive ? "is-active is-open" : isOpen ? "is-open" : "is-closed");
        tile.dataset.favId = fav.id;
        tile.title = fav.name || fav.url;
        tile.draggable = true;

        const icon = document.createElement("img");
        icon.className = "fav-icon";
        icon.alt = "";
        icon.src = (tab && tab.favIconUrl) || fav.favIconUrl || localFaviconUrl(fav.url, 64);
        icon.addEventListener("error", () => {
            const fallback = localFaviconUrl(fav.url, 64);
            if (icon.src !== fallback) {
                icon.src = fallback;
            } else {
                const letter = document.createElement("span");
                letter.className = "fav-letter";
                letter.textContent = (fav.name || "?").trim().charAt(0).toUpperCase();
                icon.replaceWith(letter);
            }
        });

        const actionBtn = document.createElement("button");
        actionBtn.type = "button";
        actionBtn.className = "fav-close-btn";
        actionBtn.textContent = isOpen ? "−" : "×";
        actionBtn.title = isOpen ? "Close Tab" : "Remove from Favorites";
        actionBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            if (isOpen) {
                await chrome.tabs.remove(tab.id).catch(() => { });
                await unlinkPin(fav.id);
            } else {
                saveFavorites(getFavorites().filter(f => f.id !== fav.id));
                await unlinkPin(fav.id);
                window.dispatchEvent(new Event("storage"));
            }
            renderCarousel();
        });

        tile.addEventListener("click", async () => {
            if (isOpen) {
                chrome.tabs.update(tab.id, { active: true });
            } else {
                const newTab = await chrome.tabs.create({ url: fav.url, active: true });
                if (newTab?.id) await linkPinToTab(fav.id, newTab.id);
                renderCarousel();
            }
        });

        tile.addEventListener("dragstart", (e) => {
            tile.classList.add("dragging");
            e.dataTransfer.effectAllowed = "copyMove";
            setDragPayload(e, {
                type: "FAVORITE",
                id: fav.id,
                url: fav.url,
                name: fav.name,
                favIconUrl: fav.favIconUrl
            });
        });
        tile.addEventListener("dragend", () => tile.classList.remove("dragging"));

        tile.append(icon, actionBtn);
        grid.appendChild(tile);
    });

    if (faviconsChanged) saveFavorites(favorites);
}

// Something was dropped on the Favorites grid
async function handleFavoritesDrop(e) {
    const data = readDragPayload(e);
    if (!data) return;

    const favs = getFavorites();

    // Work out where in the grid it was dropped
    let insertAt = favs.length;
    const targetTile = e.target.closest ? e.target.closest(".fav-tile") : null;
    if (targetTile) {
        const idx = favs.findIndex(f => f.id === targetTile.dataset.favId);
        if (idx !== -1) {
            const box = targetTile.getBoundingClientRect();
            insertAt = e.clientX > box.left + box.width / 2 ? idx + 1 : idx;
        }
    }

    if (data.type === "FAVORITE") {
        // Reorder
        const from = favs.findIndex(f => f.id === data.id);
        if (from === -1) return;
        const [moved] = favs.splice(from, 1);
        if (from < insertAt) insertAt--;
        favs.splice(insertAt, 0, moved);
        saveFavorites(favs);
    } else if (data.url) {
        const liveTabId = data.type === "PINNED_TAB" ? lastPinToTab.get(String(data.id)) : data.tabId;
        let fav = favs.find(f => f.url === data.url);

        if (!fav) {
            fav = {
                id: "fav-" + Date.now(),
                name: data.type === "PINNED_TAB" ? (data.name || cleanPinnedTitle("", data.url)) : cleanPinnedTitle(data.name, data.url),
                url: data.url,
                favIconUrl: data.favIconUrl || ""
            };
            favs.splice(insertAt, 0, fav);
            saveFavorites(favs);
        }

        // A space pin dragged up here MOVES into Favorites (like Arc)
        if (data.type === "PINNED_TAB" && data.id) {
            removePinById(data.id);
            await unlinkPin(data.id);
        }
        if (liveTabId) await linkPinToTab(fav.id, liveTabId);
    } else {
        return;
    }

    window.dispatchEvent(new Event("storage"));
    renderCarousel();
}

function wireFavoritesGrid() {
    const grid = document.getElementById("favorites-grid");
    if (!grid || grid.dataset.wired) return;
    grid.dataset.wired = "1";

    grid.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        grid.classList.add("drag-over");
    });
    grid.addEventListener("dragleave", (e) => {
        if (!grid.contains(e.relatedTarget)) grid.classList.remove("drag-over");
    });
    grid.addEventListener("drop", async (e) => {
        e.preventDefault();
        grid.classList.remove("drag-over");
        try {
            await handleFavoritesDrop(e);
        } catch (err) {
            console.error("Drop error on favorites:", err);
        }
    });
}

// Finds which pinned row or folder the dragged element should be placed before.
// Only looks at the list's own rows (top level, or one folder's contents).
function getDragAfterPinnedElement(container, y) {
    const rows = [...container.children].filter(el =>
        (el.matches(".tab-item.pinned-item") || el.matches(".pinned-folder")) && !el.classList.contains("dragging"));
    return rows.reduce((closest, child) => {
        const target = child.classList.contains("pinned-folder") ? child.querySelector(".folder-header") || child : child;
        const box = target.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) {
            return { offset: offset, element: child };
        } else {
            return closest;
        }
    }, { offset: Number.NEGATIVE_INFINITY }).element;
}

// =========================================================
// PINNED FOLDERS (data helpers live in pin-folders.js)
// =========================================================
let pendingFolderRename = null;

// Saves the order (and folder of each pin) exactly as the rows now sit on screen
function savePinnedOrderFromList(spaceId, list) {
    const pins = getSafePins();
    const mine = new Map(pins.filter(p => String(p.spaceId) === String(spaceId)).map(p => [String(p.id), p]));
    const ordered = [];
    const take = (pinId, folderId) => {
        const pin = mine.get(String(pinId));
        if (!pin) return;
        if (folderId) pin.folderId = folderId;
        else delete pin.folderId;
        ordered.push(pin);
        mine.delete(String(pinId));
    };
    for (const row of list.children) {
        if (row.matches(".pinned-item")) {
            take(row.dataset.pinId, null);
        } else if (row.matches(".pinned-folder")) {
            row.querySelectorAll(":scope > .folder-children > .pinned-item").forEach(kid => take(kid.dataset.pinId, row.dataset.folderId));
        }
    }
    ordered.push(...mine.values());
    const others = pins.filter(p => String(p.spaceId) !== String(spaceId));
    localStorage.setItem("pins", JSON.stringify([...others, ...ordered]));
}

// Adds a new pin to the list, inside a folder if one was the drop target.
// A folder shows where its first pin is, so its first pin goes where the
// (empty) folder is shown: at the top of the space.
function placeNewPin(pins, pin, folderId) {
    if (!folderId) {
        pins.push(pin);
        return;
    }
    pin.folderId = folderId;
    let lastInFolder = -1;
    pins.forEach((p, i) => { if (String(p.folderId) === String(folderId)) lastInFolder = i; });
    if (lastInFolder !== -1) {
        pins.splice(lastInFolder + 1, 0, pin);
        return;
    }
    const firstOfSpace = pins.findIndex(p => String(p.spaceId) === String(pin.spaceId));
    pins.splice(firstOfSpace === -1 ? pins.length : firstOfSpace, 0, pin);
}

// Saves open/closed (other sidebars redraw from the storage event)
function setFolderCollapsed(folderId, collapsed) {
    const folders = AxisFolders.read();
    const folder = folders.find(f => String(f.id) === String(folderId));
    if (!folder || folder.collapsed === collapsed) return;
    folder.collapsed = collapsed;
    AxisFolders.write(folders);
}

// Removing a folder keeps its tabs: they move up to where the folder was
function removeFolder(folderId) {
    const pins = getSafePins();
    pins.forEach(p => { if (String(p.folderId) === String(folderId)) delete p.folderId; });
    localStorage.setItem("pins", JSON.stringify(pins));
    AxisFolders.write(AxisFolders.read().filter(f => String(f.id) !== String(folderId)));
    window.dispatchEvent(new Event("storage"));
    renderCarousel();
}

function startFolderRename(folderId, nameEl) {
    if (!nameEl || nameEl.isContentEditable) return;
    const before = nameEl.textContent;
    nameEl.contentEditable = "true";
    nameEl.classList.add("is-editing");
    nameEl.focus();
    const range = document.createRange();
    range.selectNodeContents(nameEl);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    let done = false;
    const finish = (save) => {
        if (done) return;
        done = true;
        nameEl.contentEditable = "false";
        nameEl.classList.remove("is-editing");
        nameEl.removeEventListener("keydown", onKey);
        const value = nameEl.textContent.trim().slice(0, 60);
        if (!save || !value) {
            nameEl.textContent = before;
            return;
        }
        const folders = AxisFolders.read();
        const folder = folders.find(f => String(f.id) === String(folderId));
        if (folder && folder.name !== value) {
            folder.name = value;
            AxisFolders.write(folders);
        }
        renderCarousel();
    };
    const onKey = (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            finish(true);
        } else if (e.key === "Escape") {
            e.preventDefault();
            finish(false);
        }
        e.stopPropagation();
    };
    nameEl.addEventListener("keydown", onKey);
    nameEl.addEventListener("blur", () => finish(true), { once: true });
}

async function renderCarousel() {
    const track = document.getElementById("spaces-carousel-track");
    if (!track) return;
    fillMissingIcons();

    const spaces = getSafeSpaces();
    const activeId = getActiveSpaceId();
    currentSpaceIndex = spaces.findIndex(s => String(s.id) === activeId);
    if (currentSpaceIndex === -1) currentSpaceIndex = 0;

    // Ensure header title, space theme, and active space are always synced
    const currentSpace = spaces[currentSpaceIndex] || spaces[0];
    const titleEl = document.getElementById("active-space-title");
    if (titleEl && currentSpace) {
        titleEl.textContent = currentSpace.name;
    }
    applyThemeForActiveSpace();

    const allPins = getSafePins();
    // Folders: also turns folder names from the 0.4 importer into real folders
    const tidied = AxisFolders.tidy(spaces, allPins, AxisFolders.read());
    const pinFolders = tidied.folders;
    if (tidied.pinsChanged) localStorage.setItem("pins", JSON.stringify(allPins));
    if (tidied.foldersChanged) AxisFolders.write(pinFolders);
    const { tabSpaceMap = {} } = await chrome.storage.local.get({ tabSpaceMap: {} });
    let mapUpdated = false;

    let openTabs = [];
    try {
        openTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    } catch {
        openTabs = await chrome.tabs.query({ currentWindow: true });
    }

    const openTabIdSet = new Set(openTabs.map(t => t.id));
    const activeBrowserTab = openTabs.find(t => t.active);

    // 1. Work out which open tab (if any) belongs to each pin, across all spaces.
    //    a) A tab opened from (or dragged into) a pin is linked explicitly, so it stays
    //       that pin's tab even after you navigate around inside it.
    //    b) Otherwise a tab only counts as the pin if it's on the pin's page:
    //       exact URL first, then same page ignoring the query string.
    //    Favorites are matched first, so they win over space pins for the same page.
    const favorites = getFavorites();
    const linkables = [...favorites, ...allPins];
    const storedLinks = await getPinToTabMap();
    const pinToTab = new Map(); // pin/favorite id (string) -> tabId (number), for this render only
    const tabToPin = new Map(); // tabId -> pin/favorite id
    const knownPinIds = new Set(linkables.map(p => String(p.id)));

    for (const [pId, tId] of storedLinks) {
        if (knownPinIds.has(pId) && openTabIdSet.has(tId) && !tabToPin.has(tId)) {
            pinToTab.set(pId, tId);
            tabToPin.set(tId, pId);
        }
    }

    for (const level of ["exact", "path"]) {
        linkables.forEach(pin => {
            const pId = String(pin.id);
            if (pinToTab.has(pId)) return;
            const pinKeys = urlMatchKeys(pin.url);
            if (!pinKeys) return;

            const matchedTab = openTabs.find(t => {
                if (tabToPin.has(t.id)) return false;
                const tabKeys = urlMatchKeys(t.url || t.pendingUrl || "");
                return Boolean(tabKeys) && tabKeys[level] === pinKeys[level];
            });

            if (matchedTab) {
                pinToTab.set(pId, matchedTab.id);
                tabToPin.set(matchedTab.id, pId);
            }
        });
    }

    lastPinToTab = pinToTab;
    wireFavoritesGrid();
    renderFavorites(favorites, pinToTab, openTabs, activeBrowserTab);

    track.innerHTML = "";

    // 2. Build a Dedicated Pane for Each Space on the Continuous Track
    spaces.forEach((space) => {
        const pane = document.createElement("div");
        pane.className = "space-pane";
        pane.dataset.spaceId = space.id;

        // Divider
        const headerDiv = document.createElement("div");
        headerDiv.className = "header-divider";
        pane.appendChild(headerDiv);

        // Pinned Drop Zone
        const pinnedContainer = document.createElement("div");
        pinnedContainer.className = "drop-zone";
        pinnedContainer.id = `pinned-container-${space.id}`;
        const pinnedList = document.createElement("ul");
        pinnedList.className = "pinned-list";
        pinnedList.id = `pinned-list-${space.id}`;

        // ---- Pinned tabs and folders, in the order they're saved ----
        const makePinItem = (pin) => {
            const liveTabId = pinToTab.get(String(pin.id));
            const matchedOpenTab = liveTabId ? openTabs.find(t => t.id === liveTabId) : null;
            const isOpen = Boolean(matchedOpenTab);
            const isActive = Boolean(matchedOpenTab && activeBrowserTab && matchedOpenTab.id === activeBrowserTab.id);

            const li = document.createElement("li");
            li.className = `tab-item pinned-item ${isActive ? "tab-is-active tab-is-open" : isOpen ? "tab-is-open" : "tab-is-closed"}`;
            li.dataset.pinId = pin.id;
            li.draggable = true;

            // DRAG START: Pinned item
            li.addEventListener("dragstart", (e) => {
                e.stopPropagation();
                li.classList.add("dragging");
                e.dataTransfer.effectAllowed = "move";
                setDragPayload(e, {
                    type: "PINNED_TAB",
                    id: pin.id,
                    url: pin.url,
                    name: pin.name,
                    favIconUrl: pin.favIconUrl
                });
            });

            li.addEventListener("dragend", () => {
                li.classList.remove("dragging");
                // A cancelled drag leaves the row where it was dragged to: redraw from storage
                scheduleTabRender();
            });

            // If the tab is currently open and has a loaded favicon, save it to the pin permanently
            if (matchedOpenTab && matchedOpenTab.favIconUrl && matchedOpenTab.favIconUrl !== pin.favIconUrl) {
                pin.favIconUrl = matchedOpenTab.favIconUrl;
                let currentPins = JSON.parse(localStorage.getItem("pins")) || [];
                const pIdx = currentPins.findIndex(p => String(p.id) === String(pin.id));
                if (pIdx !== -1) {
                    currentPins[pIdx].favIconUrl = matchedOpenTab.favIconUrl;
                    localStorage.setItem("pins", JSON.stringify(currentPins));
                }
            }

            const content = document.createElement("div");
            content.className = "tab-row-content";

            const icon = document.createElement("img");
            icon.className = "tab-icon";

            let domainHostname = "about:blank";
            try { domainHostname = new URL(pin.url).hostname; } catch (e) {}

            const resolvedIcon = (matchedOpenTab && matchedOpenTab.favIconUrl)
                || pin.favIconUrl
                || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pin.url || "about:blank")}&size=32`;

            icon.src = resolvedIcon;

            // If the local chrome icon fails to load, fall back to Google's public favicon service
            icon.onerror = () => {
                icon.onerror = null;
                if (domainHostname && domainHostname !== "about:blank") {
                    icon.src = localFaviconUrl(pin.url, 32);
                }
            };

            const title = document.createElement("span");
            title.className = "tab-title";
            title.textContent = pin.name || "Pinned Tab";

            content.append(icon, title);

            const actionBtn = document.createElement("button");
            actionBtn.type = "button";
            actionBtn.className = "tab-close-btn";
            actionBtn.innerHTML = isOpen ? "−" : "×";
            actionBtn.title = isOpen ? "Close Tab" : "Remove Pin";

            actionBtn.onclick = async (e) => {
                e.stopPropagation();
                if (isOpen && matchedOpenTab) {
                    await chrome.tabs.remove(matchedOpenTab.id).catch(() => {});
                    await unlinkPin(pin.id);
                    renderCarousel();
                } else {
                    let pins = JSON.parse(localStorage.getItem("pins")) || [];
                    pins = pins.filter(p => String(p.id) !== String(pin.id));
                    localStorage.setItem("pins", JSON.stringify(pins));
                    await unlinkPin(pin.id);
                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                }
            };

            li.onclick = async () => {
                if (isOpen && matchedOpenTab) {
                    chrome.tabs.update(matchedOpenTab.id, { active: true });
                } else {
                    const newTab = await chrome.tabs.create({ url: pin.url, active: true });
                    if (newTab?.id) await linkPinToTab(pin.id, newTab.id);
                    renderCarousel();
                }
            };

            li.append(content, actionBtn);
            return li;
        };

        const makeFolderItem = (folder, folderPins) => {
            const li = document.createElement("li");
            li.className = "pinned-folder" + (folder.collapsed ? " is-collapsed" : "");
            li.dataset.folderId = folder.id;

            const head = document.createElement("div");
            head.className = "tab-item folder-header";
            head.draggable = true;
            head.title = "Click to open or close · double-click to rename";

            const content = document.createElement("div");
            content.className = "tab-row-content";
            const chevron = document.createElement("span");
            chevron.className = "folder-chevron";
            chevron.innerHTML = '<svg viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            const glyph = document.createElement("span");
            glyph.className = "folder-glyph";
            glyph.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
            const name = document.createElement("span");
            name.className = "tab-title folder-name";
            name.textContent = folder.name || "Folder";
            const count = document.createElement("span");
            count.className = "folder-count";
            count.textContent = folderPins.length ? String(folderPins.length) : "";
            content.append(chevron, glyph, name, count);

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "tab-close-btn";
            removeBtn.innerHTML = "×";
            removeBtn.title = "Remove folder (its tabs stay pinned)";
            removeBtn.onclick = (e) => {
                e.stopPropagation();
                removeFolder(folder.id);
            };
            head.append(content, removeBtn);

            // Open/close right away without redrawing, so a double-click
            // (rename) can simply undo the first click's toggle
            const toggle = () => {
                folder.collapsed = !folder.collapsed;
                li.classList.toggle("is-collapsed", folder.collapsed);
                setFolderCollapsed(folder.id, folder.collapsed);
            };
            head.addEventListener("click", (e) => {
                if (name.isContentEditable || e.detail > 1) return;
                toggle();
            });
            head.addEventListener("dblclick", (e) => {
                e.preventDefault();
                toggle();
                startFolderRename(folder.id, name);
            });
            head.addEventListener("dragstart", (e) => {
                li.classList.add("dragging");
                e.dataTransfer.effectAllowed = "move";
                setDragPayload(e, { type: "PIN_FOLDER", id: folder.id });
            });
            head.addEventListener("dragend", () => {
                li.classList.remove("dragging");
                scheduleTabRender();
            });

            const kids = document.createElement("ul");
            kids.className = "folder-children";
            folderPins.forEach(pin => kids.appendChild(makePinItem(pin)));
            if (!folderPins.length) {
                const empty = document.createElement("li");
                empty.className = "folder-empty";
                empty.textContent = "Drag tabs here";
                kids.appendChild(empty);
            }
            li.append(head, kids);
            return li;
        };

        AxisFolders.layout(space.id, allPins, pinFolders).forEach(entry => {
            pinnedList.appendChild(entry.type === "pin"
                ? makePinItem(entry.pin)
                : makeFolderItem(entry.folder, entry.pins));
        });

        // Reordering & pinning drag listeners (folders included)
        let dropFolderId = null;
        const clearFolderTarget = () => {
            dropFolderId = null;
            pinnedList.querySelectorAll(".pinned-folder.drop-target").forEach(el => el.classList.remove("drop-target"));
        };

        pinnedContainer.addEventListener("dragover", (e) => {
            e.preventDefault();
            pinnedContainer.classList.add("drag-over");

            const draggingFolder = pinnedList.querySelector(".pinned-folder.dragging");
            const draggingPin = pinnedList.querySelector(".tab-item.pinned-item.dragging");
            const overFolder = !draggingFolder && e.target.closest ? e.target.closest(".pinned-folder") : null;
            const overHeader = overFolder && e.target.closest(".folder-header");

            clearFolderTarget();
            if (overFolder && (overHeader || overFolder.classList.contains("is-collapsed") || !draggingPin)) {
                // Into this folder (header, closed folder, or a tab/Favorite from elsewhere)
                dropFolderId = overFolder.dataset.folderId;
                overFolder.classList.add("drop-target");
            }

            if (draggingPin || draggingFolder) {
                e.dataTransfer.dropEffect = "move";
                if (dropFolderId) return;
                const moving = draggingFolder || draggingPin;
                const kids = !draggingFolder && overFolder ? overFolder.querySelector(":scope > .folder-children") : null;
                const list = kids || pinnedList;
                const afterElement = getDragAfterPinnedElement(list, e.clientY);
                if (afterElement == null) list.appendChild(moving);
                else if (afterElement !== moving) list.insertBefore(moving, afterElement);
            } else {
                e.dataTransfer.dropEffect = "copy";
            }
        });

        pinnedContainer.addEventListener("dragleave", (e) => {
            if (!pinnedContainer.contains(e.relatedTarget)) {
                pinnedContainer.classList.remove("drag-over");
                clearFolderTarget();
            }
        });

        pinnedContainer.addEventListener("drop", async (e) => {
            e.preventDefault();
            pinnedContainer.classList.remove("drag-over");
            const targetFolderId = dropFolderId;
            clearFolderTarget();

            try {
                const tabData = readDragPayload(e);
                if (!tabData) return;

                let pins = JSON.parse(localStorage.getItem("pins")) || [];

                // CASE A: Reordering pins and folders within this space (the rows have
                // already been moved on screen, so save the order you see)
                if (tabData.type === "PINNED_TAB" || tabData.type === "PIN_FOLDER") {
                    if (tabData.type === "PINNED_TAB" && targetFolderId) {
                        const row = pinnedList.querySelector(`.pinned-item[data-pin-id="${CSS.escape(String(tabData.id))}"]`);
                        const kids = pinnedList.querySelector(`.pinned-folder[data-folder-id="${CSS.escape(targetFolderId)}"] > .folder-children`);
                        if (row && kids) kids.appendChild(row);
                    }
                    savePinnedOrderFromList(space.id, pinnedList);
                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                    return;
                }

                // CASE A2: A Favorite dragged down -> becomes a pin of THIS space only
                if (tabData.type === "FAVORITE" && tabData.id) {
                    const liveTabId = pinToTab.get(String(tabData.id));
                    saveFavorites(getFavorites().filter(f => f.id !== tabData.id));
                    await unlinkPin(tabData.id);

                    let targetPin = pins.find(p => String(p.spaceId) === String(space.id) && p.url === tabData.url);
                    if (!targetPin) {
                        targetPin = {
                            id: "pin-" + Date.now(),
                            name: tabData.name || cleanPinnedTitle("", tabData.url),
                            url: tabData.url,
                            favIconUrl: tabData.favIconUrl || "",
                            spaceId: space.id
                        };
                        placeNewPin(pins, targetPin, targetFolderId);
                        localStorage.setItem("pins", JSON.stringify(pins));
                    }
                    if (liveTabId) await linkPinToTab(targetPin.id, liveTabId);

                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                    return;
                }

                // CASE B: Pinning a new unpinned tab dragged from below
                const exists = pins.some(p => String(p.spaceId) === String(space.id) && p.url === tabData.url);
                if (!exists) {
                    let domainHost = "";
                    try { domainHost = new URL(tabData.url).hostname; } catch(e) {}
                    const initialIcon = tabData.favIconUrl || "";

                    const newPinId = "pin-" + Date.now();
                    placeNewPin(pins, {
                        id: newPinId,
                        name: cleanPinnedTitle(tabData.name, tabData.url),
                        url: tabData.url,
                        favIconUrl: initialIcon,
                        spaceId: space.id
                    }, targetFolderId);
                    localStorage.setItem("pins", JSON.stringify(pins));
                    // The tab you dragged in becomes this pin's tab
                    if (tabData.tabId) {
                        await linkPinToTab(newPinId, tabData.tabId);
                    }
                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                }
            } catch (err) {
                console.error("Drop error on pinned container:", err);
            }
        });
        pinnedContainer.appendChild(pinnedList);
        pane.appendChild(pinnedContainer);

// Divider
        const todayDiv = document.createElement("div");
        todayDiv.className = "today-divider";
        pane.appendChild(todayDiv);

        // UNPINNED CONTAINER (Covers the entire lower section as the drop zone)
        const unpinnedSection = document.createElement("div");
        unpinnedSection.className = "unpinned-section";

        // + NEW TAB Button
        const newTabBtn = document.createElement("div");
        newTabBtn.className = "section-title today-title";
        newTabBtn.innerHTML = `<span class="new-tab-plus">+</span><span class="new-tab-label">NEW TAB</span>`;
        newTabBtn.onclick = () => {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "OPEN_COMMAND_BAR" }, "*");
            } else {
                chrome.tabs.create({ active: true });
            }
        };
        unpinnedSection.appendChild(newTabBtn);

        // Space-Specific Unpinned Tabs List
        const unpinnedList = document.createElement("ul");
        unpinnedList.className = "unpinned-tabs";
        unpinnedList.id = `unpinned-tabs-${space.id}`;

        const spaceTabs = openTabs.filter(t => {
            if (!t.url || t.url.startsWith("chrome://") || t.url.startsWith("chrome-extension://")) return false;
            
            // STRICT: Exclude any tab associated with ANY pinned tab
            if (tabToPin.has(t.id)) return false;

            // Space-specific check
            if (!tabSpaceMap[t.id]) {
                if (String(space.id) === activeId) {
                    tabSpaceMap[t.id] = activeId;
                    mapUpdated = true;
                    return true;
                }
                return false;
            }
            return tabSpaceMap[t.id] === space.id;
        });

        spaceTabs.forEach(tab => {
            const li = document.createElement("li");
            li.className = `tab-item unpinned-item ${tab.active ? "active" : ""}`;
            li.draggable = true;

            // DRAG START: Unpinned item
            li.addEventListener("dragstart", (e) => {
                li.classList.add("dragging");
                e.dataTransfer.effectAllowed = "copyMove";
                setDragPayload(e, {
                    type: "OPEN_TAB",
                    tabId: tab.id,
                    name: tab.title,
                    url: tab.url,
                    favIconUrl: tab.favIconUrl
                });
            });

            li.addEventListener("dragend", () => {
                li.classList.remove("dragging");
            });

            const content = document.createElement("div");
            content.className = "tab-row-content";

            const icon = document.createElement("img");
            icon.className = "tab-icon";
            icon.src = tab.favIconUrl || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(tab.url || "about:blank")}&size=32`;

            const title = document.createElement("span");
            title.className = "tab-title";
            title.textContent = tab.title || "New Tab";

            content.append(icon, title);

            const closeBtn = document.createElement("button");
            closeBtn.type = "button";
            closeBtn.className = "tab-close-btn";
            closeBtn.innerHTML = "×";
            closeBtn.onclick = async (e) => {
                e.stopPropagation();
                await chrome.tabs.remove(tab.id);
                renderCarousel();
            };

            li.onclick = () => chrome.tabs.update(tab.id, { active: true });
            li.append(content, closeBtn);
            unpinnedList.appendChild(li);
        });

        unpinnedSection.appendChild(unpinnedList);

        // DROP LISTENER: Catch drops ANYWHERE in the unpinned section (including empty space)
        unpinnedSection.addEventListener("dragover", (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            unpinnedSection.classList.add("drag-over");
        });

        unpinnedSection.addEventListener("dragleave", (e) => {
            if (!unpinnedSection.contains(e.relatedTarget)) {
                unpinnedSection.classList.remove("drag-over");
            }
        });

        unpinnedSection.addEventListener("drop", async (e) => {
            e.preventDefault();
            unpinnedSection.classList.remove("drag-over");
            try {
                const tabData = readDragPayload(e);
                if (!tabData) return;

                // If dropping a PINNED tab down here -> unpin it and ensure it's open!
                if (tabData.type === "PINNED_TAB" && tabData.id) {
                    let pins = JSON.parse(localStorage.getItem("pins")) || [];
                    const pinToUnpin = pins.find(p => String(p.id) === String(tabData.id));
                    pins = pins.filter(p => String(p.id) !== String(tabData.id));
                    localStorage.setItem("pins", JSON.stringify(pins));

                    const targetUrl = tabData.url || pinToUnpin?.url;
                    const existingTabId = pinToTab.get(String(tabData.id));

                    // Remove the pin-to-tab link since it's no longer a pin
                    await unlinkPin(tabData.id);

                    // If already open, switch to it; otherwise open a new tab
                    if (existingTabId && openTabIdSet.has(existingTabId)) {
                        await chrome.tabs.update(existingTabId, { active: true });
                    } else if (targetUrl) {
                        const newTab = await chrome.tabs.create({ url: targetUrl, active: true });
                        if (newTab?.id) {
                            tabSpaceMap[newTab.id] = space.id;
                            await chrome.storage.local.set({ tabSpaceMap });
                        }
                    }

                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                }

                // A Favorite dragged into the tab list -> no longer a favorite;
                // its tab stays open and now belongs to this space
                if (tabData.type === "FAVORITE" && tabData.id) {
                    const liveTabId = pinToTab.get(String(tabData.id));
                    saveFavorites(getFavorites().filter(f => f.id !== tabData.id));
                    await unlinkPin(tabData.id);

                    if (liveTabId && openTabIdSet.has(liveTabId)) {
                        await assignTabToSpace(liveTabId, space.id);
                        await chrome.tabs.update(liveTabId, { active: true });
                    } else if (tabData.url) {
                        const newTab = await chrome.tabs.create({ url: tabData.url, active: true });
                        if (newTab?.id) await assignTabToSpace(newTab.id, space.id);
                    }

                    window.dispatchEvent(new Event("storage"));
                    renderCarousel();
                }
            } catch (err) {
                console.error("Drop error on unpinned section:", err);
            }
        });

        pane.appendChild(unpinnedSection);
        track.appendChild(pane);
    });

    if (mapUpdated) {
        chrome.storage.local.set({ tabSpaceMap });
    }

    // 3. Add "Create Space" Pane at the End of the Track
    const createPane = document.createElement("div");
    createPane.className = "space-pane create-space-view";
    createPane.innerHTML = `
        <div class="create-space-card">
            <div class="create-space-art">🗂️</div>
            <h2 class="create-space-heading">Create a Space</h2>
            <p class="create-space-subheading">Separate your tabs for life, work, projects, and more.</p>
            <div class="create-space-form">
                <input type="text" id="new-space-name-input" placeholder="Space name..." maxlength="24" autocomplete="off" />
                <div class="create-space-actions">
                    <button id="confirm-create-space-btn" type="button" class="primary-btn">Create Space</button>
                    <button id="cancel-create-space-btn" type="button" class="secondary-btn">Cancel</button>
                </div>
            </div>
        </div>
    `;
    track.appendChild(createPane);

    wireCreateSpaceEvents(createPane);

    snapTrackToIndex(currentSpaceIndex, false);
    renderSpaceDots();

    // A folder made with "New Folder" opens straight into renaming
    if (pendingFolderRename) {
        const id = pendingFolderRename;
        pendingFolderRename = null;
        const nameEl = track.querySelector(`.pinned-folder[data-folder-id="${CSS.escape(id)}"] .folder-name`);
        if (nameEl) startFolderRename(id, nameEl);
    }
}

function snapTrackToIndex(index, animate = true) {
    const track = document.getElementById("spaces-carousel-track");
    if (!track) return;

    if (!animate) {
        track.classList.add("is-swiping");
    } else {
        track.classList.remove("is-swiping");
    }

    track.style.transform = `translateX(-${index * 100}%)`;

    if (!animate) {
        void track.offsetHeight;
        track.classList.remove("is-swiping");
    }
}

// =========================================================
// 4. SPACE NAVIGATION & SWITCHING
// =========================================================
function switchToSpace(spaceId, animate = true) {
    const spaces = getSafeSpaces();
    const targetIndex = spaces.findIndex(s => String(s.id) === String(spaceId));
    if (targetIndex === -1) return;

    currentSpaceIndex = targetIndex;
    isCreatingSpace = false;

    localStorage.setItem("activeSpaceId", String(spaceId));
    chrome.storage.local.set({ activeSpaceId: String(spaceId) });

    const titleEl = document.getElementById("active-space-title");
    if (titleEl && spaces[targetIndex]) {
        titleEl.textContent = spaces[targetIndex].name;
    }

    applyThemeForActiveSpace();
    snapTrackToIndex(targetIndex, animate);
    renderSpaceDots();
}

function showCreateSpacePanel() {
    const spaces = getSafeSpaces();
    isCreatingSpace = true;
    currentSpaceIndex = spaces.length;

    const titleEl = document.getElementById("active-space-title");
    if (titleEl) titleEl.textContent = "New Space";

    snapTrackToIndex(currentSpaceIndex, true);
    renderSpaceDots();

    const input = document.getElementById("new-space-name-input");
    if (input) {
        input.value = "";
        setTimeout(() => input.focus(), 80);
    }
}

function wireCreateSpaceEvents(pane) {
    const confirmBtn = pane.querySelector("#confirm-create-space-btn");
    const cancelBtn = pane.querySelector("#cancel-create-space-btn");
    const input = pane.querySelector("#new-space-name-input");

    if (confirmBtn && input) {
        confirmBtn.onclick = () => {
            const name = input.value.trim();
            if (!name) return;
            const spaces = getSafeSpaces();
            const newId = "space-" + Date.now();
            spaces.push({
                id: newId,
                name: name,
                themeConfig: {
                    theme: "custom",
                    font: "default",
                    colors: ["#101a14", "#1f8a55"],
                    customColors: ["#101a14", "#1f8a55"],
                    nodes: [
                        { x: 30, y: 30, color: "#101a14" },
                        { x: 70, y: 30, color: "#1f8a55" }
                    ]
                }
            });
            localStorage.setItem("spaces", JSON.stringify(spaces));
            window.dispatchEvent(new Event("storage"));
            renderCarousel().then(() => switchToSpace(newId, true));
        };

        input.onkeydown = (e) => {
            if (e.key === "Enter") confirmBtn.click();
            if (e.key === "Escape") cancelBtn.click();
        };
    }

    if (cancelBtn) {
        cancelBtn.onclick = () => {
            const spaces = getSafeSpaces();
            switchToSpace(spaces[0].id, true);
        };
    }
}

// =========================================================
// 5. NATIVE MOMENTUM TRACKPAD HORIZONTAL SWIPE
// =========================================================
document.addEventListener("wheel", (e) => {
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);

    if (absX < 14 || absX < absY * 0.8) return;

    e.preventDefault();

    if (isSwipeThrottled) return;

    const spaces = getSafeSpaces();

    if (absX >= 18) {
        isSwipeThrottled = true;
        clearTimeout(wheelSwipeTimeout);
        wheelSwipeTimeout = setTimeout(() => { isSwipeThrottled = false; }, 360);

        if (e.deltaX > 0) {
            // Swipe right -> Next space
            if (currentSpaceIndex < spaces.length - 1) {
                switchToSpace(spaces[currentSpaceIndex + 1].id, true);
            } else if (currentSpaceIndex === spaces.length - 1) {
                showCreateSpacePanel();
            }
        } else {
            // Swipe left -> Previous space
            if (currentSpaceIndex > 0) {
                switchToSpace(spaces[currentSpaceIndex - 1].id, true);
            }
        }
    }
}, { passive: false, capture: true });

function renderSpaceDots() {
    const dotsContainer = document.getElementById("space-dots-container");
    if (!dotsContainer) return;
    dotsContainer.innerHTML = "";

    const spaces = getSafeSpaces();

    spaces.forEach((space, idx) => {
        const dot = document.createElement("div");
        const isActive = !isCreatingSpace && idx === currentSpaceIndex;
        dot.className = "space-dot" + (isActive ? " active" : "");
        dot.title = space.name;

        dot.onclick = (e) => {
            e.stopPropagation();
            switchToSpace(space.id, true);
        };
        dotsContainer.appendChild(dot);
    });

    const createDot = document.createElement("div");
    createDot.className = "space-dot create-dot" + (isCreatingSpace ? " active" : "");
    createDot.textContent = "+";
    createDot.title = "Create a Space";
    createDot.onclick = (e) => {
        e.stopPropagation();
        showCreateSpacePanel();
    };
    dotsContainer.appendChild(createDot);
}

// =========================================================
// 6. UNIFIED INITIALIZATION, DROPDOWN & DRAG/DROP
// =========================================================
function initSidebar() {
    const confirmBtn = document.getElementById("confirm-create-space-btn");
    const cancelBtn = document.getElementById("cancel-create-space-btn");
    const input = document.getElementById("new-space-name-input");
    const topPlusBtn = document.getElementById("add-space-btn");
    const newTabBtn = document.getElementById("new-tab-btn") || document.querySelector(".today-title");
    if (newTabBtn) {
        newTabBtn.addEventListener("click", async () => {
            // 1. Tell parent content script to show the Command Bar
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "OPEN_COMMAND_BAR" }, "*");
            } else {
                // If running inside side panel, send message to active tab
                try {
                    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
                    if (activeTab?.id) {
                        chrome.tabs.sendMessage(activeTab.id, { action: "OPEN_COMMAND_BAR" });
                    }
                } catch (e) {
                    chrome.tabs.create({ active: true });
                }
            }
        });
    }

    if (topPlusBtn) {
        topPlusBtn.onclick = (e) => {
            e.stopPropagation();
            showCreateSpacePanel();
        };
    }

    if (confirmBtn) {
        confirmBtn.onclick = () => {
            const name = (input ? input.value : "").trim();
            if (!name) return;

            const spaces = getSafeSpaces();
            const newSpaceId = "space-" + Date.now();
            const newSpace = {
                id: newSpaceId,
                name: name,
                themeConfig: {
                    theme: "custom",
                    font: "default",
                    colors: ["#101a14", "#1f8a55"],
                    customColors: ["#101a14", "#1f8a55"],
                    nodes: [
                        { x: 30, y: 30, color: "#101a14" },
                        { x: 70, y: 30, color: "#1f8a55" }
                    ]
                }
            };

            spaces.push(newSpace);
            localStorage.setItem("spaces", JSON.stringify(spaces));
            window.dispatchEvent(new Event("storage"));
            switchToSpace(newSpaceId);
        };
    }

    if (input) {
        input.addEventListener("keydown", (e) => {
            if (e.key === "Enter") confirmBtn?.click();
            if (e.key === "Escape") cancelBtn?.click();
        });
    }

    if (cancelBtn) {
        cancelBtn.onclick = () => {
            switchToSpace(getActiveSpaceId());
        };
    }

    const optionsBtn = document.getElementById("space-options-btn");
    const spaceDropdown = document.getElementById("space-dropdown");
    const menuRenameSpace = document.getElementById("menu-rename-space");
    const menuEditTheme = document.getElementById("menu-edit-theme");
    const menuManageSpaces = document.getElementById("menu-manage-spaces");
    const menuDeleteSpace = document.getElementById("menu-delete-space");

    if (optionsBtn && spaceDropdown) {
        optionsBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            spaceDropdown.classList.toggle("hidden");
        });
    }

    document.addEventListener("click", (e) => {
        if (spaceDropdown && !spaceDropdown.contains(e.target)) {
            spaceDropdown.classList.add("hidden");
        }
    });

    if (menuRenameSpace) {
        menuRenameSpace.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");

            const titleEl = document.getElementById("active-space-title");
            if (!titleEl) return;

            const spaces = getSafeSpaces();
            const activeId = getActiveSpaceId();
            const space = spaces.find(s => String(s.id) === activeId);
            if (!space) return;

            titleEl.contentEditable = "true";
            titleEl.classList.add("is-editing-title");
            titleEl.focus();

            const range = document.createRange();
            range.selectNodeContents(titleEl);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);

            let isSaved = false;

            const commitRename = () => {
                if (isSaved) return;
                isSaved = true;

                titleEl.contentEditable = "false";
                titleEl.classList.remove("is-editing-title");

                const newName = titleEl.textContent.trim();
                if (newName && newName !== space.name) {
                    space.name = newName;
                    localStorage.setItem("spaces", JSON.stringify(spaces));
                    window.dispatchEvent(new Event("storage"));
                    renderSpaceDots();
                } else {
                    titleEl.textContent = space.name;
                }
            };

            const keyHandler = (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    titleEl.blur();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    titleEl.textContent = space.name;
                    titleEl.contentEditable = "false";
                    titleEl.classList.remove("is-editing-title");
                    titleEl.removeEventListener("keydown", keyHandler);
                    titleEl.removeEventListener("blur", blurHandler);
                }
            };

            const blurHandler = () => {
                commitRename();
                titleEl.removeEventListener("keydown", keyHandler);
                titleEl.removeEventListener("blur", blurHandler);
            };

            titleEl.addEventListener("keydown", keyHandler);
            titleEl.addEventListener("blur", blurHandler);
        });
    }

    if (menuEditTheme) {
        menuEditTheme.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "TOGGLE_THEME_EDITOR" }, "*");
            } else {
                window.axisOpenWindow({
                    url: chrome.runtime.getURL("theme-editor.html"),
                    type: "popup",
                    width: 340,
                    height: 520
                });
            }
        });
    }

    const menuNewFolder = document.getElementById("menu-new-folder");
    if (menuNewFolder) {
        menuNewFolder.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");
            const folder = AxisFolders.create(getActiveSpaceId());
            pendingFolderRename = folder.id;
            renderCarousel();
        });
    }

    // Manage Spaces > Shortcuts: every Axis shortcut, click one to change it
    document.getElementById("menu-shortcuts")?.addEventListener("click", () => {
        spaceDropdown?.classList.add("hidden");
        if (window.parent && window.parent !== window) {
            window.parent.postMessage({ type: "OPEN_MANAGE_SPACES", section: "shortcuts" }, "*");
        } else {
            window.axisOpenWindow({ url: chrome.runtime.getURL("manage.html#shortcuts"), type: "popup", width: 980, height: 680 });
        }
    });

    const menuImport = document.getElementById("menu-import");
    if (menuImport) {
        menuImport.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");
            chrome.runtime.sendMessage({ action: "OPEN_IMPORT" }).catch(() => { });
        });
    }

    if (menuManageSpaces) {
        menuManageSpaces.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");

            // 1. If embedded inside a page frame (like Theme Editor), tell the parent to open the overlay
            if (window.parent && window.parent !== window) {
                window.parent.postMessage({ type: "OPEN_MANAGE_SPACES" }, "*");
            } else {
                // Standalone popup window fallback
                window.axisOpenWindow({
                    url: chrome.runtime.getURL("manage.html"),
                    type: "popup",
                    width: 980,
                    height: 680
                });
            }
        });
    }

    if (menuDeleteSpace) {
        menuDeleteSpace.addEventListener("click", () => {
            spaceDropdown?.classList.add("hidden");
            const spaces = getSafeSpaces();
            const activeId = getActiveSpaceId();
            if (spaces.length <= 1) {
                alert("You must have at least one space.");
                return;
            }
            if (confirm("Are you sure you want to delete this space and its pins?")) {
                const remaining = spaces.filter(s => String(s.id) !== activeId);
                let pins = JSON.parse(localStorage.getItem("pins")) || [];
                pins = pins.filter(p => String(p.spaceId) !== activeId);
                localStorage.setItem("spaces", JSON.stringify(remaining));
                localStorage.setItem("pins", JSON.stringify(pins));
                localStorage.setItem("activeSpaceId", remaining[0].id);
                window.dispatchEvent(new Event("storage"));
                switchToSpace(remaining[0].id);
            }
        });
    }

    // --- 1. PIN DROP ZONE ---
    const pinnedContainer = document.getElementById("pinned-container");
    if (pinnedContainer) {
        pinnedContainer.addEventListener("dragover", (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            pinnedContainer.classList.add("drag-over");
        });
        pinnedContainer.addEventListener("dragleave", (e) => {
            if (!pinnedContainer.contains(e.relatedTarget)) {
                pinnedContainer.classList.remove("drag-over");
            }
        });
        pinnedContainer.addEventListener("drop", (e) => {
            e.preventDefault();
            pinnedContainer.classList.remove("drag-over");

            try {
                const tabData = readDragPayload(e);
                if (!tabData) return;

                if (tabData.type === "PINNED_TAB") return;

                const activeId = getActiveSpaceId();
                let pins = JSON.parse(localStorage.getItem("pins")) || [];

                const exists = pins.some(p => String(p.spaceId) === String(activeId) && p.url === tabData.url);
                if (!exists) {
                    pins.push({
                        id: "pin-" + Date.now(),
                        name: cleanPinnedTitle(tabData.name, tabData.url),
                        url: tabData.url,
                        favIconUrl: tabData.favIconUrl,
                        spaceId: activeId
                    });

                    localStorage.setItem("pins", JSON.stringify(pins));
                    window.dispatchEvent(new Event("storage"));
                    scheduleTabRender();
                }
            } catch (err) {
                console.error("Drop error on pinned container:", err);
            }
        });
    }

    // --- 2. TODAY DROP ZONE ---
    const unpinnedContainer = document.getElementById("unpinned-tabs");
    if (unpinnedContainer) {
        unpinnedContainer.addEventListener("dragover", (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            unpinnedContainer.classList.add("drag-over");
        });
        unpinnedContainer.addEventListener("dragleave", (e) => {
            if (!unpinnedContainer.contains(e.relatedTarget)) {
                unpinnedContainer.classList.remove("drag-over");
            }
        });
        unpinnedContainer.addEventListener("drop", (e) => {
            e.preventDefault();
            unpinnedContainer.classList.remove("drag-over");

            try {
                const tabData = readDragPayload(e);
                if (!tabData) return;

                if (tabData.type === "PINNED_TAB" && tabData.id) {
                    let pins = JSON.parse(localStorage.getItem("pins")) || [];
                    pins = pins.filter(p => String(p.id) !== String(tabData.id));
                    localStorage.setItem("pins", JSON.stringify(pins));
                    window.dispatchEvent(new Event("storage"));
                    scheduleTabRender();
                }
            } catch (err) {
                console.error("Drop error on unpinned container:", err);
            }
        });
    }

    renderCarousel();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initSidebar);
} else {
    initSidebar();
}

window.addEventListener("storage", async (e) => {
    if (e.key === "spaces" || e.key === "pins" || e.key === "activeSpaceId" || e.key === "favorites" || e.key === "pinFolders") {
        if (!isCreatingSpace) {
            // First rebuild the carousel track so newly added/removed panes actually exist in DOM
            await renderCarousel();
            // Then cleanly jump to the active space
            switchToSpace(getActiveSpaceId(), false);
        }
    }
});

window.addEventListener("message", (e) => {
    if (e.data && (e.data.type === "THEME_UPDATED" || e.data.type === "UPDATE_THEME")) {
        applyThemeForActiveSpace();
    }
});

// ==========================================
// 8. DEBOUNCED CHROME TAB SYNCHRONIZATION
// ==========================================
let renderDebounceTimer = null;
let isDragInProgress = false;
let renderPendingAfterDrag = false;

// Pins and favorites without an icon yet (just imported, never opened): the
// background gets it from the site, and it's saved with the pin
function readList(key) {
    try {
        const list = JSON.parse(localStorage.getItem(key));
        return Array.isArray(list) ? list : [];
    } catch {
        return [];
    }
}

async function fillMissingIcons() {
    const missing = [];
    for (const item of ICON_LISTS.flatMap(readList)) {
        if (item?.favIconUrl || !/^https?:/i.test(item?.url || "") || iconsAsked.has(item.url)) continue;
        iconsAsked.add(item.url);
        missing.push(item.url);
    }
    // A few at a time, saving as they arrive
    for (let i = 0; i < missing.length; i += 6) {
        const found = new Map();
        await Promise.all(missing.slice(i, i + 6).map(async url => {
            const reply = await chrome.runtime.sendMessage({ action: "AXIS_SITE_ICON", url }).catch(() => null);
            if (reply?.icon) found.set(url, reply.icon);
        }));
        if (!found.size) continue;
        for (const key of ICON_LISTS) {
            const list = readList(key); // read again: it may have changed while we waited
            const gaps = list.filter(item => !item.favIconUrl && found.has(item.url));
            gaps.forEach(item => { item.favIconUrl = found.get(item.url); });
            if (gaps.length) localStorage.setItem(key, JSON.stringify(list));
        }
        if (!isCreatingSpace) scheduleTabRender(); // waits for any drag or rename to end
    }
}

function scheduleTabRender() {
    // Rebuilding the lists mid-drag destroys the element being dragged and
    // silently cancels the drop, so wait until the drag finishes.
    if (isDragInProgress) {
        renderPendingAfterDrag = true;
        return;
    }
    // Same while a folder is being renamed: redrawing would throw away the typing
    if (document.querySelector(".folder-name.is-editing")) {
        clearTimeout(renderDebounceTimer);
        renderDebounceTimer = setTimeout(scheduleTabRender, 400);
        return;
    }
    clearTimeout(renderDebounceTimer);
    renderDebounceTimer = setTimeout(() => {
        renderCarousel();
    }, 60);
}

document.addEventListener("dragstart", () => {
    isDragInProgress = true;
}, true);

document.addEventListener("dragend", () => {
    isDragInProgress = false;
    if (renderPendingAfterDrag) {
        renderPendingAfterDrag = false;
        scheduleTabRender();
    }
}, true);

chrome.tabs.onCreated.addListener(scheduleTabRender);
// background.js clears pin links for closed tabs; we just redraw
chrome.tabs.onRemoved.addListener(scheduleTabRender);

// Redraw when any sidebar (in any tab) links or unlinks a pin
chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "session" && Object.keys(changes).some(k => k.startsWith(PIN_TAB_PREFIX))) {
        scheduleTabRender();
    }
});
chrome.tabs.onActivated.addListener(scheduleTabRender);
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.favIconUrl || changeInfo.status === "complete" || changeInfo.title) {
        // When any tab gets its true icon, update the matching pin in localStorage immediately
        if (tab?.favIconUrl && tab?.url) {
            let pins = JSON.parse(localStorage.getItem("pins")) || [];
            let updated = false;
            pins.forEach(p => {
                if (p.url === tab.url && p.favIconUrl !== tab.favIconUrl) {
                    p.favIconUrl = tab.favIconUrl;
                    updated = true;
                }
            });
            if (updated) {
                localStorage.setItem("pins", JSON.stringify(pins));
            }
        }
        scheduleTabRender();
    }
});