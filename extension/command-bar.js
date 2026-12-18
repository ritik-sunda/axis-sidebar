// =========================================================
// AXIS COMMAND BAR (runs inside its own extension iframe)
// ---------------------------------------------------------
// Lives in an extension page, not the website's DOM, so the page underneath
// can't read what you type or the history/bookmark suggestions shown here.
// =========================================================

const cmdBar = document.getElementById("cmd-bar");
const cmdInput = document.getElementById("cmd-input");
const cmdResults = document.getElementById("cmd-results");
const inputIconContainer = document.getElementById("cmd-input-icon");
const clearBtn = document.getElementById("cmd-clear");

const MAX_RESULTS = 9;
const suggestToggle = document.getElementById("cmd-suggest-toggle");

// Google suggestions are opt-in (Chrome Web Store: a new tab page's search must
// respect the user's search settings). Picking a suggestion still searches with
// the engine chosen in Chrome. Saved in chrome.storage.local "googleSuggestions".
let googleSuggestionsOn = false;
let suggestAbort = null;

function setSuggestToggleUI() {
    suggestToggle.setAttribute("aria-checked", String(googleSuggestionsOn));
}

async function loadSuggestionSetting() {
    try {
        const { googleSuggestions = false } = await chrome.storage.local.get({ googleSuggestions: false });
        googleSuggestionsOn = Boolean(googleSuggestions);
    } catch {
        googleSuggestionsOn = false;
    }
    setSuggestToggleUI();
}

// Google's suggestion list for a query ([] if off, offline or slow)
async function fetchGoogleSuggestions(query) {
    if (!googleSuggestionsOn || !query) return [];
    if (suggestAbort) suggestAbort.abort();
    suggestAbort = new AbortController();
    const timer = setTimeout(() => suggestAbort && suggestAbort.abort(), 2500);
    try {
        const res = await fetch(
            `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`,
            { signal: suggestAbort.signal, credentials: "omit" }
        );
        const data = await res.json();
        return Array.isArray(data) && Array.isArray(data[1]) ? data[1].filter(x => typeof x === "string").slice(0, 6) : [];
    } catch {
        return [];
    } finally {
        clearTimeout(timer);
    }
}

let allTabs = [];          // every tab in this window
let switchableTabs = [];   // minus the tab you're on and empty new tabs
let pinnedEntries = [];    // Favorites + every space's pins
let pinLinks = {};         // "pinTab:<id>" -> tab id (shared with the sidebar)
let currentSuggestions = [];
let selectedIndex = 0;
let selectedKey = null;
let userMovedSelection = false;
let fetchDebounceTimer = null;
let renderGeneration = 0;

// Static icon markup only (never user data), so building it from a string is safe.
const ICONS = {
    search: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`,
    globe: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`,
    globeLarge: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`,
    searchSmall: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>`,
    clock: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>`,
    chat: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>`
};

function svgEl(markup) {
    const tpl = document.createElement("template");
    tpl.innerHTML = markup.trim();
    return tpl.content.firstElementChild;
}

// ---------------------------------------------------------
// Small helpers
// ---------------------------------------------------------
function readLocalArray(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key));
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function hostOf(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return "";
    }
}

function normalizeUrl(url) {
    try {
        const u = new URL(url);
        return (u.origin + (u.pathname.replace(/\/+$/, "") || "/") + u.search).toLowerCase();
    } catch {
        return String(url || "").toLowerCase();
    }
}

function shortUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        const path = (u.pathname === "/" ? "" : u.pathname) + (u.search || "");
        const display = u.hostname.replace(/^www\./, "") + path;
        return display.length > 52 ? display.slice(0, 49) + "..." : display;
    } catch {
        return "";
    }
}

function faviconFor(pageUrl) {
    return `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
}

const CHATGPT_HOME = "https://chatgpt.com/";
let chatgptIcon = null; // worked out each time the bar opens

const isChatGptUrl = (url) => /(^|\.)chatgpt\.com$/i.test(hostOf(url));

// Chrome saves site icons per page (e.g. chatgpt.com/c/...), and when it has none
// it silently returns its grey globe instead of an error. So find a real icon:
//   1. an open ChatGPT tab's icon
//   2. Chrome's saved icon for a ChatGPT page you've visited (if it isn't the globe)
//   3. otherwise a plain chat bubble
let defaultIconSignature = null;

async function iconSignature(src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, 16, 16);
    return ctx.getImageData(0, 0, 16, 16).data.join(",");
}

// True when Chrome handed back its "no icon saved" globe
async function isChromeDefaultIcon(src) {
    try {
        if (!defaultIconSignature) defaultIconSignature = await iconSignature(faviconFor("https://no-saved-icon.invalid/"));
        return (await iconSignature(src)) === defaultIconSignature;
    } catch {
        return true;
    }
}

async function resolveChatGptIcon() {
    const tab = allTabs.find(t => isChatGptUrl(t.url) && t.favIconUrl);
    if (tab) return tab.favIconUrl;
    try {
        const visits = await chrome.history.search({ text: "chatgpt.com", startTime: 0, maxResults: 25 });
        const pages = visits.filter(v => isChatGptUrl(v.url)).slice(0, 4);
        for (const page of pages) {
            const saved = faviconFor(page.url);
            if (!(await isChromeDefaultIcon(saved))) return saved;
        }
    } catch { }
    return "";
}

// Past searches in history, on common search engines: host pattern -> [path, query param]
const SEARCH_ENGINES = [
    [/(^|\.)google\.[a-z.]+$/i, "/search", "q"],
    [/(^|\.)bing\.com$/i, "/search", "q"],
    [/(^|\.)duckduckgo\.com$/i, "/", "q"],
    [/^search\.brave\.com$/i, "/search", "q"],
    [/(^|\.)ecosia\.org$/i, "/search", "q"],
    [/^search\.yahoo\.com$/i, "/search", "p"]
];

function pastSearchText(url) {
    try {
        const u = new URL(url);
        for (const [host, path, param] of SEARCH_ENGINES) {
            if (host.test(u.hostname) && u.pathname === path) {
                const q = (u.searchParams.get(param) || "").trim();
                if (q) return q;
            }
        }
    } catch { }
    return null;
}

function queryWords(text) {
    return text.toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesAllWords(haystack, words) {
    const h = haystack.toLowerCase();
    return words.every(w => h.includes(w));
}

function isUrlLike(text) {
    const val = text.trim();
    if (!val || /\s/.test(val)) return false;
    if (/^(https?:\/\/|chrome:\/\/|chrome-extension:\/\/|file:\/\/)/i.test(val)) return true;
    return /^([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?(\/.*)?$/i.test(val) ||
        /^localhost(:\d+)?(\/.*)?$/i.test(val) ||
        /^(\d{1,3}\.){3}\d{1,3}(:\d+)?(\/.*)?$/.test(val);
}

// Address for typed text that looks like a URL ("" if it doesn't)
function resolveTargetUrl(val) {
    const input = (val || "").trim();
    if (!input) return "";
    if (/^(https?:\/\/|chrome:\/\/|chrome-extension:\/\/|file:\/\/)/i.test(input)) return input;
    if (isUrlLike(input)) {
        // Local addresses usually don't speak https
        return (/^(localhost|(\d{1,3}\.){3}\d{1,3})/i.test(input) ? "http://" : "https://") + input;
    }
    return "";
}

function keyOf(item) {
    return item.type + "|" + (item.tabId || item.url || item.title);
}

// ---------------------------------------------------------
// Theme: match the active space
// ---------------------------------------------------------
const PRESET_COLORS = {
    "default": ["#1e1e2e", "#a78bfa"],
    "ocean": ["#102238", "#1686a3"],
    "sunset": ["#271428", "#f43f5e"],
    "Forest Mint": ["#2a3a2d", "#86c99d"],
    "Cyber Neon": ["#1a1a2e", "#a78bfa"]
};

const FONT_MAP = {
    "default": "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    "sf-pro": '-apple-system, BlinkMacSystemFont, "SF Pro", "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif',
    "serif": "Georgia, 'Times New Roman', serif",
    "monospace": "'Courier New', Courier, monospace",
    "cursive": "'Comic Sans MS', cursive, sans-serif"
};

function safeColor(value) {
    return typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : null;
}

function luminance(hex) {
    let h = String(hex || "").replace(/^#/, "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return 0.2126 * parseInt(h.slice(0, 2), 16) / 255 +
        0.7152 * parseInt(h.slice(2, 4), 16) / 255 +
        0.0722 * parseInt(h.slice(4, 6), 16) / 255;
}

function applyBarTheme() {
    const spaces = readLocalArray("spaces");
    const activeId = localStorage.getItem("activeSpaceId");
    const space = spaces.find(s => String(s.id) === String(activeId)) || spaces[0];
    const config = (space && space.themeConfig) || {};
    const theme = config.theme || "default";

    let base;
    let accent;
    let secondary = null;
    if (theme === "custom") {
        const colors = config.customColors || config.colors || [];
        base = safeColor(colors[0]) || "#1e1e2e";
        accent = safeColor(colors[1]);
        secondary = safeColor(colors[2]);
    } else {
        [base, accent] = PRESET_COLORS[theme] || PRESET_COLORS.default;
    }

    // Same light/dark rule as the sidebar (base counts most, then the glows)
    const parts = [[base, 0.5], [accent, 0.35], [secondary, 0.15]]
        .map(([c, w]) => [luminance(c), w]).filter(([l]) => l !== null);
    const total = parts.reduce((s, [, w]) => s + w, 0);
    const isLight = theme === "custom" && total > 0 &&
        parts.reduce((s, [l, w]) => s + l * w, 0) / total > 0.58;

    const root = document.documentElement;
    root.classList.toggle("light", isLight);
    root.style.setProperty("--cb-base", base);
    root.style.setProperty("--cb-glow", accent || "transparent");
    root.style.setProperty("--cb-font", FONT_MAP[config.font] || FONT_MAP.default);

    // Use the space's accent for the selected row, unless it would blend into the bar
    const accentLum = luminance(accent);
    const baseLum = luminance(base);
    if (accent && accentLum !== null && Math.abs(accentLum - baseLum) >= 0.12) {
        root.style.setProperty("--cb-sel", accent);
        root.style.setProperty("--cb-sel-fg", accentLum > 0.6 ? "#18181b" : "#ffffff");
    } else {
        root.style.removeProperty("--cb-sel");
        root.style.removeProperty("--cb-sel-fg");
    }
}

// ---------------------------------------------------------
// Favorites + pins (searchable from the bar)
// ---------------------------------------------------------
function loadPinnedEntries() {
    const spaces = readLocalArray("spaces");
    const spaceName = id => (spaces.find(s => String(s.id) === String(id)) || {}).name || "Space";
    const favorites = readLocalArray("favorites").map(f => ({ ...f, label: "Favorite" }));
    const pins = readLocalArray("pins").map(p => ({ ...p, label: "Pinned · " + spaceName(p.spaceId) }));
    return [...favorites, ...pins].filter(e => e && e.id && e.url);
}

// ---------------------------------------------------------
// Talking to the content script in the parent page
// ---------------------------------------------------------
function postToParent(message) {
    // Only non-sensitive UI signals (close / resize) ever leave this frame.
    window.parent.postMessage(message, "*");
}

function reportHeight() {
    postToParent({ type: "AXIS_CMD_RESIZE", height: Math.ceil(cmdBar.getBoundingClientRect().height) });
}

function closeCommandBar() {
    clearTimeout(fetchDebounceTimer);
    cmdInput.blur();
    postToParent({ type: "AXIS_CMD_CLOSE" });
}

// initialQuery: the first key you typed on the Axis New Tab page, so it isn't lost
function openCommandBar(initialQuery = "") {
    applyBarTheme();
    pinnedEntries = loadPinnedEntries();
    loadSuggestionSetting();

    cmdInput.value = typeof initialQuery === "string" ? initialQuery : "";
    userMovedSelection = false;
    selectedIndex = 0;
    currentSuggestions = [];
    renderList();
    updateInputChrome(cmdInput.value);

    cmdBar.classList.remove("animate-in");
    void cmdBar.offsetWidth;
    cmdBar.classList.add("animate-in");

    window.focus();
    cmdInput.focus();
    cmdInput.setSelectionRange(cmdInput.value.length, cmdInput.value.length);

    chrome.runtime.sendMessage({ action: "GET_ALL_TABS" }, (response) => {
        chrome.tabs.getCurrent(async (currentTab) => {
            const currentTabId = currentTab?.id;
            const newTabUrl = chrome.runtime.getURL("newtab.html");
            allTabs = response?.tabs || [];
            // Don't offer "Switch to Tab" for the tab you're on, or for empty new tabs
            switchableTabs = allTabs.filter(t => {
                const url = t.url || t.pendingUrl || "";
                return t.id !== currentTabId && !url.startsWith("chrome://newtab") && !url.startsWith(newTabUrl);
            });
            try {
                pinLinks = await chrome.storage.session.get(null);
            } catch {
                pinLinks = {};
            }
            chatgptIcon = await resolveChatGptIcon();
            renderSuggestions(cmdInput.value);
        });
    });
}

window.addEventListener("message", (event) => {
    // Only Axis's own script can open us: a website can't put words in the bar
    if (!window.axisFromParent(event)) return;
    if (event.data?.type === "AXIS_CMD_OPEN") {
        openCommandBar(event.data.initialQuery || "");
    }
});

// ---------------------------------------------------------
// Building results
// ---------------------------------------------------------
function tabItem(t) {
    return {
        type: "TAB",
        title: t.title || t.url,
        subtitle: shortUrl(t.url),
        url: t.url,
        tabId: t.id,
        icon: t.favIconUrl || faviconFor(t.url)
    };
}

function pinItem(entry) {
    const linkedTabId = Number(pinLinks["pinTab:" + entry.id]);
    const linkedTab = linkedTabId ? allTabs.find(t => t.id === linkedTabId) : null;
    return {
        type: "PIN",
        title: entry.name || shortUrl(entry.url),
        subtitle: shortUrl(entry.url),
        url: entry.url,
        tabId: linkedTab ? linkedTab.id : null,
        icon: entry.favIconUrl || faviconFor(entry.url),
        label: entry.label
    };
}

// Instant part: things we already know (typed text, open tabs, pins)
function buildLocalResults(raw) {
    const words = queryWords(raw);
    const urlLike = isUrlLike(raw);
    const primary = urlLike
        ? { type: "DIRECT_URL", title: raw.replace(/^https?:\/\//i, ""), url: resolveTargetUrl(raw) }
        : { type: "SEARCH", title: raw, primary: true };

    const tabs = switchableTabs
        .filter(t => matchesAllWords((t.title || "") + " " + (t.url || ""), words))
        .slice(0, 3)
        .map(tabItem);

    const pins = pinnedEntries
        .filter(e => matchesAllWords((e.name || "") + " " + e.url, words))
        .slice(0, 3)
        .map(pinItem);

    return { raw, words, urlLike, primary, tabs, pins };
}

// Puts everything in order, with no duplicates
function assembleResults(local, remote) {
    const results = [];
    const seenUrls = new Set();
    const seenSearches = new Set([local.raw.toLowerCase()]);

    const addPage = (item) => {
        const key = normalizeUrl(item.url);
        if (seenUrls.has(key)) return;
        seenUrls.add(key);
        results.push(item);
    };

    results.push(local.primary);
    if (local.primary.type === "DIRECT_URL") seenUrls.add(normalizeUrl(local.primary.url));

    local.tabs.forEach(addPage);
    local.pins.forEach(addPage);

    if (remote) {
        const pastSearches = [];
        const pages = [];
        (remote.historyItems || []).forEach(h => {
            const pastQuery = pastSearchText(h.url);
            if (pastQuery) {
                if (!seenSearches.has(pastQuery.toLowerCase())) {
                    seenSearches.add(pastQuery.toLowerCase());
                    pastSearches.push({ type: "HISTORY_SEARCH", title: pastQuery });
                }
            } else {
                pages.push({
                    type: h.type === "BOOKMARK" ? "BOOKMARK" : "HISTORY_PAGE",
                    title: h.title || shortUrl(h.url),
                    subtitle: shortUrl(h.url),
                    url: h.url,
                    icon: faviconFor(h.url)
                });
            }
        });

        pages.filter(p => p.type === "BOOKMARK").slice(0, 2).forEach(addPage);
        pages.filter(p => p.type === "HISTORY_PAGE").slice(0, 3).forEach(addPage);

        const searches = pastSearches.slice(0, 2);
        (remote.webSuggestions || []).forEach(text => {
            if (searches.length >= 4 || seenSearches.has(text.toLowerCase())) return;
            seenSearches.add(text.toLowerCase());
            searches.push({ type: "SEARCH", title: text, suggestion: true });
        });
        if (!(remote.webSuggestions || []).length) searches.push(...pastSearches.slice(2, 3));
        results.push(...searches);
    }

    if (!local.urlLike) {
        results.push({
            type: "ASK_AI",
            title: local.raw,
            url: `https://chatgpt.com/?q=${encodeURIComponent(local.raw)}`,
            // ChatGPT's own site icon (see resolveChatGptIcon)
            icon: chatgptIcon
        });
    }

    // Top hit: typing the start of a site you've got open/pinned/visited ("git" -> github.com)
    // jumps that site to the top, like Chrome's address bar.
    if (!local.urlLike && local.words.length === 1) {
        const q = local.words[0];
        const hitIndex = results.findIndex(r =>
            ["TAB", "PIN", "BOOKMARK", "HISTORY_PAGE"].includes(r.type) && hostOf(r.url).startsWith(q));
        if (hitIndex > 0) {
            const [hit] = results.splice(hitIndex, 1);
            results.unshift(hit);
        }
    }

    return results.slice(0, MAX_RESULTS);
}

function updateInputChrome(raw) {
    clearBtn.hidden = !raw;
    if (isUrlLike(raw)) {
        inputIconContainer.replaceChildren(svgEl(ICONS.globeLarge));
    } else {
        inputIconContainer.replaceChildren(svgEl(ICONS.search));
    }
}

function renderSuggestions(query) {
    clearTimeout(fetchDebounceTimer);
    const generation = ++renderGeneration;
    const raw = query.trim();
    updateInputChrome(raw);

    if (!raw) {
        currentSuggestions = switchableTabs.slice(0, 6).map(tabItem);
        commitResults();
        return;
    }

    const local = buildLocalResults(raw);
    currentSuggestions = assembleResults(local, null);
    commitResults();

    fetchDebounceTimer = setTimeout(async () => {
        const historyPromise = new Promise(resolve => {
            chrome.runtime.sendMessage({ action: "FETCH_COMMAND_SUGGESTIONS", query: raw }, (response) => {
                resolve(response || { historyItems: [] });
            });
        });
        const [response, webSuggestions] = await Promise.all([historyPromise, fetchGoogleSuggestions(raw)]);
        // Ignore late answers for an older query
        if (generation !== renderGeneration) return;
        currentSuggestions = assembleResults(local, { ...response, webSuggestions });
        commitResults();
    }, 60);
}

// Keep the row you moved to selected when more results arrive
function commitResults() {
    if (userMovedSelection && selectedKey) {
        const idx = currentSuggestions.findIndex(s => keyOf(s) === selectedKey);
        if (idx >= 0) {
            selectedIndex = idx;
        } else {
            userMovedSelection = false;
            selectedIndex = 0;
        }
    } else {
        selectedIndex = 0;
    }
    renderList();
}

// ---------------------------------------------------------
// Rendering
// ---------------------------------------------------------

// Bold every part of the text that matches what you typed
function appendHighlighted(parent, text, words) {
    const lower = text.toLowerCase();
    const ranges = [];
    words.forEach(w => {
        let from = 0;
        let at;
        while (w && (at = lower.indexOf(w, from)) !== -1) {
            ranges.push([at, at + w.length]);
            from = at + w.length;
        }
    });
    ranges.sort((a, b) => a[0] - b[0]);
    const merged = [];
    ranges.forEach(r => {
        const last = merged[merged.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
        else merged.push([...r]);
    });

    let pos = 0;
    merged.forEach(([s, e]) => {
        if (s > pos) parent.append(text.slice(pos, s));
        const mark = document.createElement("span");
        mark.className = "hl";
        mark.textContent = text.slice(s, e);
        parent.append(mark);
        pos = e;
    });
    if (pos < text.length) parent.append(text.slice(pos));
}

// Search suggestions: bold the part you HAVEN'T typed yet (like Chrome)
function appendCompletion(parent, text, typed) {
    if (typed && text.toLowerCase().startsWith(typed.toLowerCase()) && text.length > typed.length) {
        parent.append(text.slice(0, typed.length));
        const rest = document.createElement("span");
        rest.className = "hl";
        rest.textContent = text.slice(typed.length);
        parent.append(rest);
    } else {
        parent.append(text);
    }
}

function buildIcon(item) {
    const wrap = document.createElement("div");
    wrap.className = "cmd-row-icon";

    const iconUrl = item.type === "DIRECT_URL" ? faviconFor(item.url) : item.icon;
    if (iconUrl) {
        const img = document.createElement("img");
        img.alt = "";
        img.src = iconUrl;
        img.addEventListener("error", () => {
            const fallback = item.type === "ASK_AI" ? "" : faviconFor(item.url);
            if (fallback && img.src !== fallback) {
                img.src = fallback;
            } else {
                wrap.classList.remove("is-favicon");
                img.replaceWith(svgEl(item.type === "ASK_AI" ? ICONS.chat : ICONS.globe));
            }
        });
        wrap.classList.add("is-favicon");
        wrap.appendChild(img);
        return wrap;
    }

    const icon = { SEARCH: ICONS.searchSmall, HISTORY_SEARCH: ICONS.clock, ASK_AI: ICONS.chat }[item.type] || ICONS.globe;
    wrap.appendChild(svgEl(icon));
    return wrap;
}

const ACTION_TEXT = {
    DIRECT_URL: "Open",
    SEARCH: "Search",
    HISTORY_SEARCH: "Search",
    TAB: "Switch to Tab",
    BOOKMARK: "Open",
    HISTORY_PAGE: "Open",
    ASK_AI: "Ask ChatGPT"
};

function labelFor(item) {
    if (item.type === "TAB") return "Open tab";
    if (item.type === "PIN") return item.label;
    if (item.type === "BOOKMARK") return "Bookmark";
    if (item.type === "ASK_AI") return "ChatGPT";
    return "";
}

function actionFor(item) {
    if (item.type === "PIN") return item.tabId ? "Switch to Tab" : "Open";
    return ACTION_TEXT[item.type] || "Open";
}

function renderList() {
    const typed = cmdInput.value.trim();
    const words = queryWords(typed);
    cmdResults.replaceChildren();

    currentSuggestions.forEach((item, index) => {
        const row = document.createElement("div");
        row.className = "cmd-row" + (index === selectedIndex ? " selected" : "");
        row.setAttribute("role", "option");
        row.dataset.index = String(index);

        const text = document.createElement("div");
        text.className = "cmd-row-text";

        const title = document.createElement("span");
        title.className = "cmd-row-title";
        const titleText = item.title || "";
        if (item.type === "SEARCH" && !item.primary || item.type === "HISTORY_SEARCH") {
            appendCompletion(title, titleText, typed);
        } else if (["TAB", "PIN", "BOOKMARK", "HISTORY_PAGE"].includes(item.type)) {
            appendHighlighted(title, titleText, words);
        } else {
            title.textContent = titleText;
        }
        text.appendChild(title);

        if (item.subtitle) {
            const sub = document.createElement("span");
            sub.className = "cmd-row-sub";
            sub.textContent = item.subtitle;
            text.appendChild(sub);
        }

        const meta = document.createElement("div");
        meta.className = "cmd-row-meta";
        const labelText = labelFor(item);
        if (labelText) {
            const label = document.createElement("span");
            label.className = "cmd-row-label";
            label.textContent = labelText;
            meta.appendChild(label);
        }
        const action = document.createElement("span");
        action.className = "cmd-row-action";
        const kbd = document.createElement("kbd");
        kbd.textContent = "↵";
        action.append(actionFor(item), kbd);
        meta.appendChild(action);

        row.append(buildIcon(item), text, meta);

        // Keep focus in the input while clicking
        row.addEventListener("mousedown", (e) => e.preventDefault());
        row.addEventListener("click", () => executeSelection(item));
        // Hovering moves the one selection highlight (mousemove, not mouseenter, so
        // results appearing under a still mouse don't steal the selection)
        row.addEventListener("mousemove", () => {
            if (selectedIndex !== index) selectIndex(index, false);
        });

        cmdResults.appendChild(row);
    });

    cmdBar.classList.toggle("has-results", currentSuggestions.length > 0);
    reportHeight();
}

function selectIndex(index, scroll = true) {
    if (!currentSuggestions.length) return;
    selectedIndex = (index + currentSuggestions.length) % currentSuggestions.length;
    selectedKey = keyOf(currentSuggestions[selectedIndex]);
    userMovedSelection = true;
    cmdResults.querySelectorAll(".cmd-row").forEach((row, i) => {
        row.classList.toggle("selected", i === selectedIndex);
        if (scroll && i === selectedIndex) row.scrollIntoView({ block: "nearest" });
    });
}

// ---------------------------------------------------------
// Actions & keyboard
// ---------------------------------------------------------
function executeSelection(item) {
    const typed = cmdInput.value;
    closeCommandBar();

    if (item && (item.type === "TAB" || item.type === "PIN") && item.tabId) {
        chrome.runtime.sendMessage({ action: "ACTIVATE_TAB", tabId: item.tabId });
        return;
    }

    // Searches use the search engine chosen in Chrome's settings (Chrome Search API)
    if (item && (item.type === "SEARCH" || item.type === "HISTORY_SEARCH")) {
        chrome.runtime.sendMessage({ action: "RUN_SEARCH", text: item.title });
        return;
    }

    const finalUrl = (item && item.url && item.url.trim()) ? item.url.trim() : resolveTargetUrl(typed);
    if (finalUrl) {
        chrome.runtime.sendMessage({ action: "NAVIGATE_OR_NEW_TAB", url: finalUrl });
    } else if (typed.trim()) {
        chrome.runtime.sendMessage({ action: "RUN_SEARCH", text: typed.trim() });
    }
}

cmdInput.addEventListener("keydown", (e) => {
    // Tab / Shift+Tab work like the arrow keys
    const down = e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey);
    const up = e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey);

    if (down || up) {
        e.preventDefault();
        selectIndex(selectedIndex + (down ? 1 : -1));
    } else if (e.key === "Enter") {
        e.preventDefault();
        const textValue = cmdInput.value.trim();
        if (currentSuggestions[selectedIndex]) {
            executeSelection(currentSuggestions[selectedIndex]);
        } else if (textValue) {
            executeSelection(null);
        }
    }
});

// Escape closes the bar from anywhere inside this frame
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        e.preventDefault();
        closeCommandBar();
    }
});

cmdInput.addEventListener("input", () => {
    userMovedSelection = false;
    renderSuggestions(cmdInput.value);
});

suggestToggle.addEventListener("mousedown", (e) => e.preventDefault()); // keep typing focus
suggestToggle.addEventListener("click", async () => {
    googleSuggestionsOn = !googleSuggestionsOn;
    setSuggestToggleUI();
    try {
        await chrome.storage.local.set({ googleSuggestions: googleSuggestionsOn });
    } catch { }
    userMovedSelection = false;
    renderSuggestions(cmdInput.value);
    cmdInput.focus();
});

clearBtn.addEventListener("mousedown", (e) => e.preventDefault());
clearBtn.addEventListener("click", () => {
    cmdInput.value = "";
    userMovedSelection = false;
    renderSuggestions("");
    cmdInput.focus();
});

updateInputChrome("");
applyBarTheme();
