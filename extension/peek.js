// =========================================================
// PEEK PANEL (the page inside the Peek overlay)
// ---------------------------------------------------------
// The overlay only gets a one-time ticket in its address. The real link
// comes from the background, and only for the tab the Peek was opened in,
// so another website can't embed this page to show something of its own.
// =========================================================
(function () {
    "use strict";

    const ticket = new URLSearchParams(location.search).get("t") || "";
    // A Peek left open while Axis was updated can't reach Axis any more: do nothing quietly
    const send = (msg) => {
        try {
            return chrome.runtime.sendMessage(msg).catch(() => null);
        } catch {
            return Promise.resolve(null);
        }
    };
    const frame = document.getElementById("peek-frame");
    const spinner = document.getElementById("peek-spinner");
    const message = document.getElementById("peek-message");

    function showMessage(text) {
        spinner.classList.add("hidden");
        message.textContent = text;
        message.hidden = false;
    }

    function setHeader(url) {
        try {
            const u = new URL(url);
            document.getElementById("peek-host").textContent = u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "");
            document.getElementById("peek-icon").src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
        } catch { }
    }

    send({ action: "PEEK_FRAME_READY", ticket })
        .then((reply) => {
            if (!reply?.url) return showMessage("This Peek has expired. Close it and open the link again.");
            setHeader(reply.url);
            frame.src = reply.url;
        })
        .catch(() => showMessage("This Peek couldn't load."));

    frame.addEventListener("load", () => {
        if (!frame.src) return;
        spinner.classList.add("hidden");
        frame.classList.add("loaded");
    });

    // ---------------------------------------------------------
    // A site that only allows itself in a normal tab: say so, with a button
    // (instead of switching you to a tab out of the blue)
    // ---------------------------------------------------------
    const blocked = document.getElementById("peek-blocked");
    const blockedBack = document.getElementById("peek-blocked-back");
    let lastShownUrl = null; // the last page that actually showed in this Peek

    function hostName(url) {
        try {
            return new URL(url).hostname.replace(/^www\./, "");
        } catch {
            return "";
        }
    }

    function showBlocked(url) {
        setHeader(url);
        spinner.classList.add("hidden");
        frame.classList.remove("loaded");
        const host = hostName(url);
        document.getElementById("peek-blocked-title").textContent =
            host ? `${host} can't be shown in a Peek` : "This site can't be shown in a Peek";
        document.getElementById("peek-blocked-icon").src =
            chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=64`);
        blockedBack.hidden = !lastShownUrl || lastShownUrl === url;
        blocked.hidden = false;
        document.getElementById("peek-blocked-open").focus();
    }

    blockedBack.addEventListener("click", () => {
        if (!lastShownUrl) return;
        blocked.hidden = true;
        spinner.classList.remove("hidden");
        setHeader(lastShownUrl);
        frame.src = lastShownUrl;
    });

    document.getElementById("peek-blocked-open").addEventListener("click", () => {
        send({ action: "PEEK_EXPAND" });
    });

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.ticket !== ticket) return;
        // The site moved somewhere else inside the Peek: show where
        if (msg.action === "PEEK_NAVIGATED" && msg.url) {
            lastShownUrl = msg.url;
            blocked.hidden = true;
            setHeader(msg.url);
        }
        if (msg.action === "PEEK_BLOCKED" && msg.url) showBlocked(msg.url);
    });

    document.getElementById("peek-open").addEventListener("click", () => {
        send({ action: "PEEK_EXPAND" });
    });
    // Close: the page around the Peek starts its closing animation at once
    // (only this frame can ask it to), then Axis tidies up
    const closePeek = () => {
        try { window.parent.postMessage({ type: "AXIS_PEEK_CLOSE_NOW" }, "*"); } catch { }
        send({ action: "PEEK_CLOSE" });
    };
    document.getElementById("peek-close").addEventListener("click", () => {
        closePeek();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closePeek();
    });
})();
