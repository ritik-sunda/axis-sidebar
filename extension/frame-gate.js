// Axis pages that websites can load only start when Axis itself opened them.
//   Framed in a website: content.js hands the frame a one-time ticket, which the background checks.
//   Opened as a tab or popup window: Axis puts a one-time code in the address.
// A website can load these pages too, but has neither, so its copy stays empty.
(function () {
    // ---------------------------------------------------------
    // CUT OFF: after Axis is updated, reloaded or reinstalled, a copy of this
    // page left in an open tab can no longer reach Axis. Everything it tries
    // fails ("Extension context invalidated"), and it could write stale data
    // back into Axis's storage. So once cut off it ignores events and stays
    // quiet; the new version takes over when the tab is used or reloaded.
    // ---------------------------------------------------------
    window.axisAlive = () => {
        try {
            return Boolean(globalThis.chrome && chrome.runtime && chrome.runtime.id);
        } catch {
            return false;
        }
    };
    const cutOff = (err) => !window.axisAlive() || /Extension context invalidated/i.test(String((err && err.message) || err || ""));
    // Registered before the page's own scripts, so these run first
    ["storage", "message", "focus", "visibilitychange"].forEach(type => {
        window.addEventListener(type, (e) => {
            if (!window.axisAlive()) e.stopImmediatePropagation();
        }, true);
    });
    window.addEventListener("unhandledrejection", (e) => { if (cutOff(e.reason)) e.preventDefault(); });
    window.addEventListener("error", (e) => { if (cutOff(e.error || e.message)) e.preventDefault(); });

    const script = document.currentScript;
    const early = []; // messages that arrive before the page's scripts are running
    const hold = e => { if (e.data?.type !== "AXIS_TICKET") early.push({ data: e.data, origin: e.origin, source: e.source }); };
    let started = false;
    let parentKey = ""; // secret shared with the content script that made this frame

    // The website shares a window with our content script, so e.source alone can't tell
    // them apart: messages from a website page must also carry this frame's secret
    window.axisFromParent = e => window.parent !== window && e.source === window.parent &&
        (e.origin === location.origin || (parentKey !== "" && e.data?.key === parentKey));

    // Opens an Axis page in its own window, with the code that lets it start
    window.axisOpenWindow = async (options) => {
        const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join("");
        await chrome.storage.session.set({ ["open:" + key]: true });
        const url = new URL(options.url);
        url.searchParams.set("open", key);
        return chrome.windows.create({ ...options, url: url.href });
    };

    function start() {
        if (started) return;
        started = true;
        window.axisVerified = true;
        const files = script.dataset.load.split(" ");
        let left = files.length;
        for (const file of files) {
            const s = document.createElement("script");
            s.src = file;
            s.async = false; // keep the original order
            s.onload = s.onerror = () => {
                if (--left) return;
                window.removeEventListener("message", hold);
                early.forEach(m => window.dispatchEvent(new MessageEvent("message", m)));
            };
            document.body.appendChild(s);
        }
    }

    // Not framed: the side panel (which isn't a tab), or a window Axis opened
    async function startTopLevel() {
        if (!(await chrome.tabs.getCurrent()) || history.state?.axisOpened) return start();
        const code = new URLSearchParams(location.search).get("open");
        if (!code) return;
        const name = "open:" + code;
        if (!(await chrome.storage.session.get(name))[name]) return;
        await chrome.storage.session.remove(name); // works once
        history.replaceState({ axisOpened: true }, ""); // so reloading still works
        start();
    }

    if (window.parent === window) return startTopLevel();

    window.addEventListener("message", hold);

    // Inside another Axis page: trust it if that page is ungated (New Tab) or was verified itself
    let parentPage = null;
    try {
        if (window.parent.location.origin === location.origin) parentPage = window.parent;
    } catch { /* a website: cross-origin */ }
    if (parentPage) {
        let tries = 100;
        (function wait() {
            const ungated = parentPage.parent === parentPage && !parentPage.document.querySelector('script[src="frame-gate.js"]');
            if (parentPage.axisVerified || ungated) start();
            else if (--tries) setTimeout(wait, 50);
        })();
        return;
    }

    window.addEventListener("message", async (e) => {
        if (started || e.source !== window.parent || e.data?.type !== "AXIS_TICKET") return;
        const reply = await chrome.runtime.sendMessage({ action: "AXIS_REDEEM_TICKET", ticket: String(e.data.ticket) });
        if (!reply?.ok) return;
        parentKey = String(e.data.key || "");
        start();
    });
})();
