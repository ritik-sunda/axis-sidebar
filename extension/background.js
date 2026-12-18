function configurePanel() {
    return chrome.sidePanel.setPanelBehavior({
        openPanelOnActionClick: true
    }).catch((error) => console.error("Could not configure toolbar:", error));
}

// Single consolidated install & update listener
chrome.runtime.onInstalled.addListener((details) => {
    configurePanel();

    if (details.reason === "install") {
        chrome.storage.local.get(["spaces", "activeSpaceId"], (data) => {
            if (!data.spaces || data.spaces.length === 0) {
                chrome.storage.local.set({
                    spaces: [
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
                                    { x: 70, y: 30, color: "#1f8a55" }
                                ]
                            }
                        }
                    ],
                    activeSpaceId: "space-1"
                });
            }
        });
    }

    // Load Axis into the tabs that are already open, WITHOUT reloading them
    // (reloading every tab lost anything half-typed in forms).
    injectIntoOpenTabs();
});

async function injectIntoOpenTabs() {
    let tabs = [];
    try {
        tabs = await chrome.tabs.query({});
    } catch {
        return;
    }
    for (const tab of tabs) {
        // Only normal web pages; sleeping (discarded) tabs pick Axis up when you open them
        if (!tab.id || tab.discarded || !/^(https?|file):/i.test(tab.url || "")) continue;
        try {
            await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["content.css"] });
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["shortcuts.js", "content.js"] });
        } catch {
            // Pages Chrome doesn't let extensions into (Web Store, some file:// pages, ...)
        }
    }
}

chrome.runtime.onStartup.addListener(configurePanel);
configurePanel();

// =========================================================
// AXIS NEW TAB PAGE HELPERS
// =========================================================
const AXIS_NEW_TAB_URL = chrome.runtime.getURL("newtab.html");

// True when the message came from a tab showing the Axis New Tab page.
// (Chrome reports an overridden new tab as chrome://newtab/.)
function isAxisNewTab(tab) {
    const url = (tab && (tab.url || tab.pendingUrl)) || "";
    return url.startsWith("chrome://newtab") || url.startsWith(AXIS_NEW_TAB_URL);
}

// =========================================================
// COMMAND BAR BACKGROUND QUERY ENGINE
// =========================================================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "GET_ALL_TABS") {
        chrome.tabs.query({ currentWindow: true }, (tabs) => {
            sendResponse({ tabs: tabs });
        });
        return true;
    }

    if (msg.action === "ACTIVATE_TAB" && msg.tabId) {
        chrome.tabs.update(msg.tabId, { active: true }, (tab) => {
            if (tab?.windowId) {
                chrome.windows.update(tab.windowId, { focused: true });
            }
            // "Switch to Tab" from an empty new tab: close the new tab (like Chrome does)
            if (sender.tab?.id && sender.tab.id !== msg.tabId && isAxisNewTab(sender.tab)) {
                chrome.tabs.remove(sender.tab.id).catch(() => { });
            }
        });
        return true;
    }

    // "Import tabs & spaces..." from the sidebar or Manage Spaces:
    // reuse an import tab that's already open, otherwise open one next to this tab
    if (msg.action === "OPEN_IMPORT") {
        (async () => {
            const base = chrome.runtime.getURL("import.html");
            const hash = msg.section === "backup" ? "#backup" : "";
            const all = await chrome.tabs.query({});
            const existing = all.find(t => (t.url || t.pendingUrl || "").startsWith(base));
            if (existing) {
                // Only the #part changes, so the page isn't reloaded
                await chrome.tabs.update(existing.id, { active: true, ...(hash ? { url: base + hash } : {}) });
                await chrome.windows.update(existing.windowId, { focused: true });
                return;
            }
            let from = sender.tab;
            if (!from) [from] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
            await chrome.tabs.create({
                url: base + hash,
                active: true,
                ...(from ? { index: from.index + 1, windowId: from.windowId } : {})
            });
        })().catch(error => console.error("Axis: couldn't open the import page", error));
        return false;
    }

    if (msg.action === "NAVIGATE_OR_NEW_TAB" && msg.url) {
        (async () => {
            const { activeSpaceId = "space-1", tabSpaceMap = {} } = await chrome.storage.local.get({
                activeSpaceId: "space-1",
                tabSpaceMap: {}
            });

            // From the Axis New Tab page: load it right here instead of
            // leaving an empty new tab behind
            if (sender.tab?.id && isAxisNewTab(sender.tab)) {
                await chrome.tabs.update(sender.tab.id, { url: msg.url });
                tabSpaceMap[sender.tab.id] = activeSpaceId;
                await chrome.storage.local.set({ tabSpaceMap });
                return;
            }

            const newTab = await chrome.tabs.create({ url: msg.url, active: true });
            if (newTab.id) {
                tabSpaceMap[newTab.id] = activeSpaceId;
                await chrome.storage.local.set({ tabSpaceMap });
            }
        })();
        return true;
    }

    // Searches use the search engine the user chose in Chrome (Chrome Search API).
    // Required by the Chrome Web Store for new tab pages with a search box, and it
    // means Axis never overrides the user's search settings.
    if (msg.action === "RUN_SEARCH" && typeof msg.text === "string" && msg.text.trim()) {
        const text = msg.text.trim().slice(0, 1000);
        const query = sender.tab?.id && isAxisNewTab(sender.tab)
            ? { text, tabId: sender.tab.id }        // from the Axis New Tab page: search right there
            : { text, disposition: "NEW_TAB" };     // from a website: open results in a new tab
        chrome.search.query(query).catch((error) => console.error("Axis search failed:", error));
        return false;
    }

    // Command bar suggestions from the user's own bookmarks and history.
    // (No web suggestions: they'd come from Google even if the user picked
    // a different search engine.)
    if (msg.action === "FETCH_COMMAND_SUGGESTIONS") {
        const query = (msg.query || "").trim();
        if (!query) {
            sendResponse({ historyItems: [] });
            return true;
        }

        const historyPromise = chrome.history ? chrome.history.search({ text: query, maxResults: 12 }) : Promise.resolve([]);
        const bookmarksPromise = chrome.bookmarks ? chrome.bookmarks.search(query) : Promise.resolve([]);

        Promise.all([historyPromise, bookmarksPromise]).then(([historyList, bookmarkList]) => {
            const historyItems = [];
            const seenUrls = new Set();

            // Bookmarks first
            (bookmarkList || []).slice(0, 3).forEach(b => {
                if (b.url && !seenUrls.has(b.url)) {
                    seenUrls.add(b.url);
                    historyItems.push({
                        type: "BOOKMARK",
                        title: b.title || b.url,
                        url: b.url
                    });
                }
            });

            // Browser History
            (historyList || []).forEach(h => {
                if (h.url && !seenUrls.has(h.url) && historyItems.length < 10) {
                    seenUrls.add(h.url);
                    historyItems.push({
                        type: "HISTORY",
                        title: h.title || h.url,
                        url: h.url
                    });
                }
            });

            sendResponse({ historyItems });
        }).catch(() => {
            sendResponse({ historyItems: [] });
        });

        return true; // Keep asynchronous channel open
    }
});

// =========================================================
// SPACE-SPECIFIC TAB ISOLATION ENGINE
// =========================================================
chrome.tabs.onCreated.addListener(async (tab) => {
    const { activeSpaceId = "space-1", tabSpaceMap = {} } = await chrome.storage.local.get({
        activeSpaceId: "space-1",
        tabSpaceMap: {}
    });

    if (tab.id && activeSpaceId) {
        tabSpaceMap[tab.id] = activeSpaceId;
        await chrome.storage.local.set({ tabSpaceMap });
    }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
    const { tabSpaceMap = {} } = await chrome.storage.local.get({ tabSpaceMap: {} });
    if (tabSpaceMap[tabId]) {
        delete tabSpaceMap[tabId];
        await chrome.storage.local.set({ tabSpaceMap });
    }
});

// =========================================================
// PIN <-> TAB LINKS (shared by every sidebar via chrome.storage.session)
// =========================================================
// The background is the single place that cleans up links whose tab has closed.
chrome.tabs.onRemoved.addListener(async (tabId) => {
    const links = await chrome.storage.session.get(null);
    const stale = Object.keys(links).filter(key => key.startsWith("pinTab:") && Number(links[key]) === tabId);
    if (stale.length) {
        await chrome.storage.session.remove(stale);
    }
});
// =========================================================
// KEYBOARD SHORTCUTS (set in chrome://extensions/shortcuts)
// =========================================================
const COMMAND_MESSAGES = {
    "toggle-sidebar": { action: "AXIS_TOGGLE_SIDEBAR" },
    "open-command-palette": { action: "OPEN_COMMAND_BAR" },
    "next-space": { action: "AXIS_SPACE_STEP", step: 1 },
    "previous-space": { action: "AXIS_SPACE_STEP", step: -1 }
};

async function handleCommand(command, tab) {
    const msg = COMMAND_MESSAGES[command];
    if (!msg) return;
    if (!tab?.id) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) return;

    try {
        await chrome.tabs.sendMessage(tab.id, msg);
        return;
    } catch {
        // Chrome's own pages (Settings, Web Store...) where Axis can't run
    }
    if (command === "open-command-palette") {
        await chrome.tabs.create({ url: chrome.runtime.getURL("newtab.html#search"), index: tab.index + 1, windowId: tab.windowId });
    } else if (command === "toggle-sidebar") {
        await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => { });
    } else {
        // Only an open side panel listens for this one
        chrome.runtime.sendMessage({ action: "AXIS_SPACE_STEP_PANEL", step: msg.step }).catch(() => { });
    }
}

chrome.commands.onCommand.addListener((command, tab) => {
    handleCommand(command, tab).catch(error => console.error("Axis shortcut failed:", error));
});

// Shortcuts you set in Manage Spaces (handled by Axis on pages and in its panels)
chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.action !== "AXIS_RUN_COMMAND" || !Object.prototype.hasOwnProperty.call(COMMAND_MESSAGES, msg.command)) return false;
    // Only from Axis itself: its page script or its own pages
    if (sender.id !== chrome.runtime.id) return false;
    handleCommand(msg.command, sender.tab).catch(error => console.error("Axis shortcut failed:", error));
    return false;
});

// =========================================================
// MEDIA CONTROLS: tabs playing sound, shown at the bottom of the sidebar
// ---------------------------------------------------------
// Uses permissions Axis already has: "tabs" (which tabs are playing,
// mute) and "scripting" + site access (play/pause the page's video or audio).
// =========================================================
const MEDIA_PAUSED_KEY = "mediaPausedTabs";
const mediaInfoCache = new Map(); // tabId -> { at, info }

async function getPausedMediaTabs() {
    const data = await chrome.storage.session.get({ [MEDIA_PAUSED_KEY]: {} });
    return data[MEDIA_PAUSED_KEY] || {};
}

async function setPausedMediaTab(tabId, paused) {
    const map = await getPausedMediaTabs();
    if (paused) map[tabId] = Date.now();
    else delete map[tabId];
    await chrome.storage.session.set({ [MEDIA_PAUSED_KEY]: map });
}

// Song/video title and artwork, when the site tells the browser (Media Session)
async function readMediaInfo(tabId) {
    const cached = mediaInfoCache.get(tabId);
    if (cached && Date.now() - cached.at < 4000) return cached.info;
    let info = null;
    try {
        const results = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: "MAIN",
            func: () => {
                const m = navigator.mediaSession && navigator.mediaSession.metadata;
                if (!m || !m.title) return null;
                const art = (m.artwork || []).map(a => a.src).filter(Boolean);
                return { title: String(m.title).slice(0, 200), artist: String(m.artist || "").slice(0, 200), artwork: art[art.length - 1] || "" };
            }
        });
        info = results.map(r => r.result).find(Boolean) || null;
    } catch {
        info = null;
    }
    mediaInfoCache.set(tabId, { at: Date.now(), info });
    return info;
}

async function listMediaTabs() {
    const paused = await getPausedMediaTabs();
    const tabs = await chrome.tabs.query({});
    const list = tabs.filter(t => t.audible || paused[t.id]);
    const out = [];
    for (const tab of list.slice(0, 6)) {
        // Chrome keeps saying "audible" for a moment after the sound stops,
        // so only a tab still audible a while after Axis paused it was played again
        const justPaused = paused[tab.id] && Date.now() - paused[tab.id] < 4000;
        if (tab.audible && paused[tab.id] && !justPaused) await setPausedMediaTab(tab.id, false);
        const playing = Boolean(tab.audible) && !justPaused;
        const info = await readMediaInfo(tab.id);
        out.push({
            tabId: tab.id,
            windowId: tab.windowId,
            active: tab.active,
            title: info?.title || tab.title || "",
            subtitle: info?.artist || (() => { try { return new URL(tab.url).hostname.replace(/^www\./, ""); } catch { return ""; } })(),
            artwork: info?.artwork || "",
            favIconUrl: tab.favIconUrl || "",
            url: tab.url || "",
            playing,
            muted: Boolean(tab.mutedInfo?.muted)
        });
    }
    return out;
}

// Pauses everything playing in the page, or resumes what Axis paused.
// Asks the page first (Chrome's "audible" lags behind by a second or two).
async function toggleMediaPlayback(tabId) {
    const probe = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => {
            const found = [];
            const walk = (root) => {
                root.querySelectorAll("video, audio").forEach(el => found.push(el));
                root.querySelectorAll("*").forEach(el => { if (el.shadowRoot) walk(el.shadowRoot); });
            };
            walk(document);
            return found.some(el => !el.paused && !el.ended);
        }
    });
    const pause = probe.some(r => r.result === true);
    const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        args: [pause],
        func: (pause) => {
            const found = [];
            const walk = (root) => {
                root.querySelectorAll("video, audio").forEach(el => found.push(el));
                root.querySelectorAll("*").forEach(el => { if (el.shadowRoot) walk(el.shadowRoot); });
            };
            walk(document);
            let changed = 0;
            if (pause) {
                found.forEach(el => {
                    if (!el.paused) {
                        el.dataset.axisPaused = "1";
                        el.pause();
                        changed++;
                    }
                });
            } else {
                let targets = found.filter(el => el.dataset.axisPaused === "1");
                if (!targets.length) targets = found.filter(el => el.currentTime > 0 && !el.ended).slice(0, 1);
                targets.forEach(el => {
                    delete el.dataset.axisPaused;
                    const p = el.play();
                    if (p && p.catch) p.catch(() => { });
                    changed++;
                });
            }
            return changed;
        }
    });
    const changed = results.reduce((n, r) => n + (Number(r.result) || 0), 0);
    if (changed) await setPausedMediaTab(tabId, pause);
    return { ok: changed > 0, paused: pause && changed > 0 };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "MEDIA_LIST") {
        listMediaTabs().then(tabs => sendResponse({ tabs })).catch(() => sendResponse({ tabs: [] }));
        return true;
    }
    if (msg.action === "MEDIA_TOGGLE" && Number.isInteger(msg.tabId)) {
        toggleMediaPlayback(msg.tabId).then(sendResponse).catch(() => sendResponse({ ok: false }));
        return true;
    }
    if (msg.action === "MEDIA_MUTE" && Number.isInteger(msg.tabId)) {
        chrome.tabs.get(msg.tabId)
            .then(tab => chrome.tabs.update(msg.tabId, { muted: !tab.mutedInfo?.muted }))
            .then(() => sendResponse({ ok: true }))
            .catch(() => sendResponse({ ok: false }));
        return true;
    }
    if (msg.action === "MEDIA_DISMISS" && Number.isInteger(msg.tabId)) {
        setPausedMediaTab(msg.tabId, false).then(() => sendResponse({ ok: true }));
        return true;
    }
    if (msg.action === "MEDIA_SHOW_TAB" && Number.isInteger(msg.tabId)) {
        chrome.tabs.update(msg.tabId, { active: true })
            .then(tab => chrome.windows.update(tab.windowId, { focused: true }))
            .then(() => sendResponse({ ok: true }))
            .catch(() => sendResponse({ ok: false }));
        return true;
    }
    return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
    mediaInfoCache.delete(tabId);
    getPausedMediaTabs().then(map => {
        if (map[tabId]) setPausedMediaTab(tabId, false);
    });
});

// =========================================================
// PEEK: open a link in a panel over the current page (like Arc)
// ---------------------------------------------------------
// The panel lives inside the page, so it also works when Chrome is in
// full screen on a Mac (where a new window would open in its own space).
//
// Most sites refuse to be shown inside another page (X-Frame-Options or
// CSP frame-ancestors). While a Peek is open, a session rule lifts that
// for frames in THAT tab only, and only for frames loaded by the Peek
// itself (started by Axis, or by a site already open in the Peek, never
// by the page underneath). The rule is removed as soon as the Peek closes.
// =========================================================
const PEEK_KEY = "peekTabs";
const PEEK_RULE_BASE = 7000;

function setupContextMenus() {
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({ id: "axis-peek", title: "Open in Peek", contexts: ["link"] }, () => void chrome.runtime.lastError);
    });
}

chrome.runtime.onInstalled.addListener(setupContextMenus);
chrome.runtime.onStartup.addListener(setupContextMenus);

async function getPeeks() {
    const data = await chrome.storage.session.get({ [PEEK_KEY]: {} });
    return data[PEEK_KEY] || {};
}

async function savePeeks(map) {
    await chrome.storage.session.set({ [PEEK_KEY]: map });
}

function hostOfUrl(url) {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return "";
    }
}

// Only X-Frame-Options is relaxed, never a site's Content-Security-Policy, and only for:
//   - the frame Axis's own Peek page loads (the link you chose)
//   - the peeked site moving around inside itself (never it framing other sites)
const PEEK_SITE_RULE = 2000; // second rule id = ruleId + this

const peekRuleIds = (peek) => [peek.ruleId, peek.ruleId + PEEK_SITE_RULE];

function peekRules(peek, tabId) {
    const action = { type: "modifyHeaders", responseHeaders: [{ header: "x-frame-options", operation: "remove" }] };
    const base = { tabIds: [tabId], resourceTypes: ["sub_frame"] };
    const rules = [{ id: peek.ruleId, priority: 1, action, condition: { ...base, initiatorDomains: [chrome.runtime.id] } }];
    const sites = peek.domains;
    if (sites.length) {
        const condition = { ...base, initiatorDomains: sites, requestDomains: sites };
        // Peeking a parent domain of the page underneath mustn't loosen anything for that page
        if (sites.some(host => peek.topHost.endsWith("." + host))) condition.excludedInitiatorDomains = [peek.topHost];
        rules.push({ id: peek.ruleId + PEEK_SITE_RULE, priority: 1, action, condition });
    }
    return rules;
}

async function closePeek(tabId, { tellPage = true } = {}) {
    const peeks = await getPeeks();
    const peek = peeks[tabId];
    if (!peek) return;
    delete peeks[tabId];
    await savePeeks(peeks);
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: peekRuleIds(peek) }).catch(() => { });
    if (tellPage) chrome.tabs.sendMessage(Number(tabId), { action: "AXIS_CLOSE_PEEK" }).catch(() => { });
}

async function openPeek(url, tab) {
    if (!/^https?:/i.test(url || "") || !tab?.id) {
        if (url && tab) await chrome.tabs.create({ url, index: tab.index + 1, windowId: tab.windowId });
        return;
    }
    await closePeek(tab.id);

    const peeks = await getPeeks();
    const used = new Set(Object.values(peeks).map(p => p.ruleId));
    let ruleId = PEEK_RULE_BASE + (tab.id % 1000);
    while (used.has(ruleId)) ruleId++;

    const topHost = hostOfUrl(tab.url);
    const firstHost = hostOfUrl(url);
    const peek = {
        url,
        currentUrl: url,
        ticket: crypto.randomUUID(),
        ticketUsed: false,
        ruleId,
        topHost,
        // Sites shown in this Peek (never the page underneath's own host)
        domains: firstHost && firstHost !== topHost ? [firstHost] : [],
        frameId: null
    };
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: peekRuleIds(peek), addRules: peekRules(peek, tab.id) });
    peeks[tab.id] = peek;
    await savePeeks(peeks);

    try {
        await chrome.tabs.sendMessage(tab.id, {
            action: "AXIS_SHOW_PEEK",
            frameUrl: chrome.runtime.getURL(`peek.html?t=${encodeURIComponent(peek.ticket)}`)
        });
    } catch {
        // A page Axis can't run on: open the link in a new tab instead
        await closePeek(tab.id, { tellPage: false });
        await chrome.tabs.create({ url, index: tab.index + 1, windowId: tab.windowId });
    }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "axis-peek" && info.linkUrl) {
        openPeek(info.linkUrl, tab).catch(error => console.error("Axis Peek failed:", error));
    }
});

// Follow the site as you click around inside the Peek
chrome.webNavigation.onCommitted.addListener(async (details) => {
    const peeks = await getPeeks();
    const peek = peeks[details.tabId];
    if (!peek) return;
    if (details.frameId === 0) {
        // The page underneath went somewhere else: the Peek is gone with it
        closePeek(details.tabId, { tellPage: false });
        return;
    }
    if (peek.frameId == null || details.parentFrameId !== peek.frameId) return;
    peek.currentUrl = details.url;
    peek.loaded = true;
    const host = hostOfUrl(details.url);
    if (host && host !== peek.topHost && !peek.domains.includes(host)) {
        peek.domains.push(host);
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: peekRuleIds(peek), addRules: peekRules(peek, details.tabId) }).catch(() => { });
    }
    await savePeeks(peeks);
    chrome.runtime.sendMessage({ action: "PEEK_NAVIGATED", ticket: peek.ticket, url: details.url }).catch(() => { });
});

// A site whose Content-Security-Policy refuses to be framed (Reddit, GitHub...)
// can't be peeked. The Peek stays open and says so, with an "Open as tab"
// button (for the link you chose, or a link you click inside the Peek).
chrome.webNavigation.onErrorOccurred.addListener(async (details) => {
    if (details.error !== "net::ERR_BLOCKED_BY_RESPONSE") return;
    const peeks = await getPeeks();
    const peek = peeks[details.tabId];
    if (!peek || peek.frameId == null || details.parentFrameId !== peek.frameId) return;
    const target = /^https?:/i.test(details.url || "") ? details.url : peek.url;
    peek.currentUrl = target; // what "Open as tab" opens
    await savePeeks(peeks);
    chrome.runtime.sendMessage({ action: "PEEK_BLOCKED", ticket: peek.ticket, url: target }).catch(() => { });
});

chrome.tabs.onRemoved.addListener((tabId) => {
    closePeek(tabId, { tellPage: false });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const tabId = sender.tab?.id;
    if (msg.action === "PEEK_FRAME_READY" && tabId != null) {
        (async () => {
            const peeks = await getPeeks();
            const peek = peeks[tabId];
            const ownPage = (sender.url || "").startsWith(chrome.runtime.getURL("peek.html"));
            if (!peek || !ownPage || peek.ticketUsed || msg.ticket !== peek.ticket) return sendResponse({});
            peek.ticketUsed = true;
            peek.frameId = sender.frameId;
            await savePeeks(peeks);
            sendResponse({ url: peek.url });
        })();
        return true;
    }
    // Press and hold a link: from the page itself (never from a frame inside it)
    if (msg.action === "PEEK_LINK" && tabId != null && sender.frameId === 0) {
        if (typeof msg.url === "string" && /^https?:\/\//i.test(msg.url)) {
            openPeek(msg.url, sender.tab).catch(error => console.error("Axis Peek failed:", error));
        }
        return false;
    }
    if (msg.action === "PEEK_CLOSE" && tabId != null) {
        closePeek(tabId);
        return false;
    }
    if (msg.action === "AXIS_PEEK_CLOSED" && tabId != null) {
        closePeek(tabId, { tellPage: false });
        return false;
    }
    if (msg.action === "PEEK_EXPAND" && tabId != null) {
        (async () => {
            const peeks = await getPeeks();
            const peek = peeks[tabId];
            if (!peek) return;
            const { activeSpaceId, tabSpaceMap = {} } = await chrome.storage.local.get({ activeSpaceId: null, tabSpaceMap: {} });
            const created = await chrome.tabs.create({
                url: peek.currentUrl || peek.url,
                active: true,
                index: sender.tab.index + 1,
                windowId: sender.tab.windowId
            });
            if (created.id && activeSpaceId) {
                tabSpaceMap[created.id] = activeSpaceId;
                await chrome.storage.local.set({ tabSpaceMap });
            }
            await closePeek(tabId);
        })().catch(error => console.error("Axis Peek failed:", error));
        return false;
    }
    return false;
});

// Nothing from an earlier session can still be open
chrome.declarativeNetRequest.getSessionRules().then(rules => {
    const stale = rules.map(r => r.id).filter(id => id >= PEEK_RULE_BASE && id < PEEK_RULE_BASE + 5000);
    getPeeks().then(peeks => {
        const live = new Set(Object.values(peeks).flatMap(peekRuleIds));
        const remove = stale.filter(id => !live.has(id));
        if (remove.length) chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: remove });
    });
}).catch(() => { });

// =========================================================
// FRAME TICKETS: proof that an Axis page was framed by Axis, not by a website
// =========================================================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const tabId = sender.tab?.id;
    if (tabId == null) return false;
    if (msg?.action === "AXIS_NEW_TICKET" && sender.frameId === 0) {
        const ticket = crypto.randomUUID();
        chrome.storage.session.set({ ["ticket:" + ticket]: tabId }).then(() => sendResponse({ ticket }), () => sendResponse({}));
        return true;
    }
    if (msg?.action === "AXIS_REDEEM_TICKET" && typeof msg.ticket === "string") {
        const key = "ticket:" + msg.ticket;
        chrome.storage.session.get(key).then(async data => {
            const ok = data[key] === tabId;
            if (ok) await chrome.storage.session.remove(key); // works once
            sendResponse({ ok });
        }, () => sendResponse({ ok: false }));
        return true;
    }
    return false;
});

// =========================================================
// SITE ICONS for pins and favorites Chrome has no saved icon for (freshly
// imported ones). Asked of the site itself, never of an icon service.
// =========================================================
const ICON_FILE_LIMIT = 200 * 1024;
const iconRequests = new Map(); // page URL -> request in progress

async function readUpTo(response, limit) {
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (size <= limit) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
    }
    reader.cancel().catch(() => { });
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// No cookies and no referrer: the site only sees that someone asked for its icon
const askSite = (url) => fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) });

const toBase64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
};

// The icons a page names in its <link> tags, best first
function iconLinks(html, baseUrl) {
    const found = [];
    for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
        const attr = (name) => {
            const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
            return m ? (m[1] ?? m[2] ?? m[3]).replace(/&amp;/g, "&") : "";
        };
        const rel = attr("rel").toLowerCase().split(/\s+/);
        const touch = rel.includes("apple-touch-icon");
        if (!touch && !rel.includes("icon")) continue;
        let url;
        try { url = new URL(attr("href"), baseUrl); } catch { continue; }
        if (!attr("href") || !["http:", "https:", "data:"].includes(url.protocol)) continue;
        const size = parseInt(attr("sizes"), 10) || 32;
        // Ordinary icons of at least 32px first, smallest of those; then the rest
        found.push({ url: url.href, rank: (touch ? 2000 : 0) + (size >= 32 ? size : 1000 - size) });
    }
    return found.sort((a, b) => a.rank - b.rank).map(f => f.url);
}

// Downloads an icon and returns it as a small picture that can be saved with the pin
async function loadIcon(url) {
    const response = await askSite(url);
    if (!response.ok) return "";
    const bytes = await readUpTo(response, ICON_FILE_LIMIT);
    if (!bytes.length || bytes.length > ICON_FILE_LIMIT) return "";
    const start = new TextDecoder().decode(bytes.subarray(0, 300)).trimStart();
    const type = response.headers.get("content-type") || "";
    if (/svg/i.test(type) || /^<(\?xml|svg)/i.test(start)) {
        // Shown only through <img>, where an SVG can't run scripts or load anything
        return /<svg[\s>]/i.test(new TextDecoder().decode(bytes)) ? `data:image/svg+xml;base64,${toBase64(bytes)}` : "";
    }
    // Redrawn as PNG; anything that isn't really a picture fails here
    const picture = await createImageBitmap(new Blob([bytes], { type }));
    const canvas = new OffscreenCanvas(64, 64);
    canvas.getContext("2d").drawImage(picture, 0, 0, 64, 64);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return `data:image/png;base64,${toBase64(new Uint8Array(await png.arrayBuffer()))}`;
}

async function findSiteIcon(pageUrl) {
    const page = new URL(pageUrl);
    const bare = (host) => host.replace(/^www\./, "");
    const sameSite = (a, b) => a === b || a.endsWith("." + b) || b.endsWith("." + a);
    let candidates = [];
    try {
        const response = await askSite(page.href);
        // A redirect to somewhere else (usually a sign-in site) would give the wrong icon
        if (sameSite(bare(new URL(response.url).hostname), bare(page.hostname)) && /html/i.test(response.headers.get("content-type") || "")) {
            const html = new TextDecoder().decode(await readUpTo(response, 512 * 1024));
            candidates = iconLinks(html, response.url).slice(0, 3);
        }
    } catch { }
    candidates.push(new URL("/favicon.ico", page).href);
    for (const url of candidates) {
        try {
            const icon = await loadIcon(url);
            if (icon) return icon;
        } catch { }
    }
    return "";
}

// Does Chrome already have an icon for this page? (If not it hands back its globe.)
async function chromeHasIcon(pageUrl) {
    const saved = async (url) => toBase64(new Uint8Array(await (await fetch(
        chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`))).arrayBuffer()));
    try {
        return (await saved(pageUrl)) !== (await saved("https://no-saved-icon.invalid/"));
    } catch {
        return false;
    }
}

async function siteIcon(pageUrl) {
    if (typeof pageUrl !== "string" || !/^https?:/i.test(pageUrl) || await chromeHasIcon(pageUrl)) return "";
    const key = "siteIcon:" + pageUrl;
    const known = await chrome.storage.session.get(key);
    if (key in known) return known[key];
    if (!iconRequests.has(key)) {
        iconRequests.set(key, findSiteIcon(pageUrl).then(async icon => {
            if (navigator.onLine) await chrome.storage.session.set({ [key]: icon }).catch(() => { });
            return icon;
        }).finally(() => iconRequests.delete(key)));
    }
    return iconRequests.get(key);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Only Axis's own pages may ask, never a content script on a website
    if (msg?.action !== "AXIS_SITE_ICON" || !(sender.url || "").startsWith(chrome.runtime.getURL(""))) return false;
    siteIcon(msg.url).then(icon => sendResponse({ icon }), () => sendResponse({}));
    return true;
});


// =========================================================
// FEEDBACK WHEN AXIS IS REMOVED
// ---------------------------------------------------------
// Chrome opens this page right after Axis is uninstalled. It has to be a
// normal web page (Axis is already gone by then). Only Axis's version number
// is added to it, so you know which version people are leaving from.
// =========================================================
const UNINSTALL_FEEDBACK_URL = "https://docs.google.com/forms/d/e/1FAIpQLSeylaexr1HVOmZymGPxdmuRkhJ1O2z1x_EnEaZTttKGz7q-5w/viewform?usp=pp_url&entry.1485021091=AXIS_VERSION";

function setUninstallPage() {
    if (!/^https:\/\//.test(UNINSTALL_FEEDBACK_URL)) return;
    const version = encodeURIComponent(chrome.runtime.getManifest().version);
    // The form's pre-filled "Axis version" answer is the word AXIS_VERSION
    const url = UNINSTALL_FEEDBACK_URL.replace(/\{version\}|AXIS_VERSION/g, version);
    chrome.runtime.setUninstallURL(url.slice(0, 1023)).catch(() => { });
}

chrome.runtime.onInstalled.addListener(setUninstallPage);
chrome.runtime.onStartup.addListener(setUninstallPage);
setUninstallPage();
