// =========================================================
// AXIS SHORTCUTS (shared by the page script, Axis's own panels and Manage Spaces)
// ---------------------------------------------------------
// Chrome doesn't let an extension change its own browser-wide shortcuts
// (only chrome://extensions/shortcuts can), so the keys you set in Manage
// Spaces are handled by Axis itself: on websites and in Axis's own pages and
// panels. Chrome's shortcuts (manifest "commands") keep working everywhere.
//
// chrome.storage.local:
//   axisShortcuts: { [actionId]: { code, key, meta, ctrl, alt, shift } }
//   peekTrigger:   "enter" (point at a link + press the Peek key; default)
//                  | "hold" (press and hold a link)
//   peekKey:       the Peek key for "enter" mode (default: Enter, no modifiers)
// =========================================================
// Each copy is its own (after an update the previous version's copy can still
// be in the page: it steps aside as soon as a newer one is here)
var AxisShortcuts = (() => {
    const me = {};
    globalThis.__axisShortcutsOwner = me;
    const current = () => {
        if (globalThis.__axisShortcutsOwner !== me) return false;
        try {
            return Boolean(chrome.runtime && chrome.runtime.id);
        } catch {
            return false;
        }
    };

    const STORE_KEY = "axisShortcuts";
    const PEEK_MODE_KEY = "peekTrigger";
    const PEEK_KEY_KEY = "peekKey";

    const ACTIONS = [
        { id: "toggle-sidebar", name: "Show or hide the sidebar" },
        { id: "open-command-palette", name: "Open the command bar" },
        { id: "next-space", name: "Next space" },
        { id: "previous-space", name: "Previous space" }
    ];
    const ACTION_IDS = new Set(ACTIONS.map(a => a.id));

    const PEEK_DEFAULT_KEY = { code: "Enter", key: "Enter", meta: false, ctrl: false, alt: false, shift: false };
    const MODIFIER_CODES = /^(Meta|Control|Alt|Shift|OS|CapsLock|Fn)/;

    const isMac = /Mac|iPhone|iPad/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent);

    // A key press as a shortcut (null for a modifier key on its own)
    function fromEvent(e) {
        if (!e || !e.code || MODIFIER_CODES.test(e.code)) return null;
        return { code: e.code, key: e.key, meta: !!e.metaKey, ctrl: !!e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey };
    }

    function clean(sc) {
        if (!sc || typeof sc !== "object" || typeof sc.code !== "string" || !sc.code || sc.code.length > 40) return null;
        return {
            code: sc.code,
            key: typeof sc.key === "string" ? sc.key.slice(0, 20) : "",
            meta: !!sc.meta, ctrl: !!sc.ctrl, alt: !!sc.alt, shift: !!sc.shift
        };
    }

    function same(a, b) {
        return !!a && !!b && a.code === b.code && a.meta === b.meta && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;
    }

    function matches(sc, e) {
        return !!sc && e.code === sc.code && !!e.metaKey === sc.meta && !!e.ctrlKey === sc.ctrl &&
            !!e.altKey === sc.alt && !!e.shiftKey === sc.shift;
    }

    const KEY_NAMES = {
        Enter: isMac ? "↵ Return" : "Enter", NumpadEnter: "Enter", Space: "Space", Tab: "Tab", Backspace: "⌫",
        Delete: "Del", Escape: "Esc", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
        PageUp: "Page Up", PageDown: "Page Down", Home: "Home", End: "End", Minus: "-", Equal: "=",
        BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",",
        Period: ".", Slash: "/", Backquote: "`"
    };

    function keyName(sc) {
        if (KEY_NAMES[sc.code]) return KEY_NAMES[sc.code];
        let m = sc.code.match(/^Key([A-Z])$/);
        if (m) return m[1];
        m = sc.code.match(/^(?:Digit|Numpad)(\d)$/);
        if (m) return m[1];
        if (/^F\d{1,2}$/.test(sc.code)) return sc.code;
        return (sc.key && sc.key.length === 1 ? sc.key.toUpperCase() : sc.key) || sc.code;
    }

    // "⌃⌥⇧⌘K" on a Mac, "Ctrl+Alt+Shift+K" elsewhere
    function format(sc) {
        if (!sc) return "";
        if (isMac) {
            return (sc.ctrl ? "⌃" : "") + (sc.alt ? "⌥" : "") + (sc.shift ? "⇧" : "") + (sc.meta ? "⌘" : "") + keyName(sc);
        }
        return [sc.ctrl && "Ctrl", sc.alt && "Alt", sc.shift && "Shift", sc.meta && "Win", keyName(sc)].filter(Boolean).join("+");
    }

    // What's held right now while recording ("⌘⇧…")
    function formatHeld(e) {
        if (isMac) return (e.ctrlKey ? "⌃" : "") + (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (e.metaKey ? "⌘" : "");
        return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Win"].filter(Boolean).join("+");
    }

    // An action shortcut needs ⌘, ⌃ or ⌥ (or is a function key), so typing is never hijacked
    function checkAction(sc) {
        if (!sc) return "Press a key.";
        if (/^F\d{1,2}$/.test(sc.code)) return null;
        if (!sc.meta && !sc.ctrl && !sc.alt) return isMac ? "Use ⌘, ⌃ or ⌥ with a key." : "Use Ctrl or Alt with a key.";
        if (["Escape", "Tab"].includes(sc.code)) return "That key is used by the browser.";
        return null;
    }

    // The Peek key only works while pointing at a link (and never while typing)
    function checkPeek(sc) {
        if (!sc) return "Press a key.";
        if (["Escape", "Tab", "Backspace"].includes(sc.code)) return "Pick another key.";
        return null;
    }

    async function read() {
        try {
            const data = await chrome.storage.local.get({ [STORE_KEY]: {}, [PEEK_MODE_KEY]: "enter", [PEEK_KEY_KEY]: null });
            const shortcuts = {};
            Object.entries(data[STORE_KEY] || {}).forEach(([id, sc]) => {
                const c = clean(sc);
                if (ACTION_IDS.has(id) && c) shortcuts[id] = c;
            });
            return {
                shortcuts,
                peekMode: data[PEEK_MODE_KEY] === "hold" ? "hold" : "enter",
                peekKey: clean(data[PEEK_KEY_KEY]) || { ...PEEK_DEFAULT_KEY }
            };
        } catch {
            return { shortcuts: {}, peekMode: "enter", peekKey: { ...PEEK_DEFAULT_KEY } };
        }
    }

    async function saveShortcut(id, sc) {
        if (!ACTION_IDS.has(id)) return;
        const data = await chrome.storage.local.get({ [STORE_KEY]: {} });
        const all = data[STORE_KEY] || {};
        const c = clean(sc);
        if (c) all[id] = c;
        else delete all[id];
        await chrome.storage.local.set({ [STORE_KEY]: all });
    }

    // Runs your Axis shortcuts in this page or panel
    let state = null;
    let listening = false;

    function isTyping(target) {
        const el = target && target.nodeType === 1 ? target : document.activeElement;
        return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
    }

    function listen(onAction) {
        if (listening) return;
        listening = true;
        const load = () => read().then(s => { state = s; });
        load();
        try {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === "local" && (changes[STORE_KEY] || changes[PEEK_MODE_KEY] || changes[PEEK_KEY_KEY])) load();
            });
        } catch { }
        window.addEventListener("keydown", (e) => {
            if (!current() || !state || !e.isTrusted || e.repeat || e.isComposing || api.recording) return;
            const action = ACTIONS.find(a => matches(state.shortcuts[a.id], e));
            if (!action) return;
            // A plain letter with only ⌥ types a character on a Mac: leave text fields alone then
            if (isTyping(e.target) && !e.metaKey && !e.ctrlKey && !/^F\d/.test(e.code)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            onAction(action.id);
        }, true);
    }

    // In Axis's own panels: ask the background to do it (same as Chrome's shortcut)
    function runInBackground(id) {
        try {
            chrome.runtime.sendMessage({ action: "AXIS_RUN_COMMAND", command: id }).catch(() => { });
        } catch { }
    }

    const api = {
        ACTIONS, PEEK_DEFAULT_KEY, STORE_KEY, PEEK_MODE_KEY, PEEK_KEY_KEY, isMac,
        fromEvent, clean, same, matches, format, formatHeld, checkAction, checkPeek,
        read, saveShortcut, listen, runInBackground, isTyping, current,
        recording: false
    };
    return api;
})();
globalThis.AxisShortcuts = AxisShortcuts;

// Axis's own panels (sidebar, command bar, theme panel, Manage Spaces...):
// shortcuts pressed while one of them has the keyboard
if (typeof location !== "undefined" && location.protocol === "chrome-extension:" && !/\/(newtab|import)\.html$/.test(location.pathname)) {
    AxisShortcuts.listen(AxisShortcuts.runInBackground);
}
