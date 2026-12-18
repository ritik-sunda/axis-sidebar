(async function initArcSidebar() {
    // Axis can arrive twice in one page: Chrome's normal content script, plus
    // background.js loading it into already-open tabs after an install/update.
    // Only one copy of THIS version may run.
    const previous = globalThis.__axisSidebar;
    if (previous && previous.runtime === chrome.runtime && chrome.runtime?.id) return;
    const thisCopy = { runtime: chrome.runtime };
    globalThis.__axisSidebar = thisCopy;
    // False once a newer version of Axis has arrived in this page, or this one
    // has been disconnected by an update: its key and mouse handlers step aside
    const isCurrentCopy = () => {
        if (globalThis.__axisSidebar !== thisCopy) return false;
        try {
            return Boolean(chrome.runtime && chrome.runtime.id);
        } catch {
            return false;
        }
    };

    // After an update, the previous version's sidebar is still in the page but
    // can't talk to the extension any more. Remove it so this version takes over.
    ['arc-sidebar-hover-trigger', 'arc-sidebar-drawer', 'arc-theme-editor-drawer', 'arc-manage-spaces-drawer',
        'arc-command-bar-backdrop', 'arc-cmd-anim-styles', 'axis-media-cropper',
        'axis-peek-overlay', 'axis-peek-bar', 'axis-hold-ring'
    ].forEach(id => document.getElementById(id)?.remove());

    // Origin of our own extension pages (sidebar, theme editor, manage spaces, command bar)
    const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;

    // Give each frame we create a one-time ticket once it has loaded (see frame-gate.js)
    function vouchFor(frame) {
        // A secret only this script and the frame know, sent along with every message to it
        frame.axisKey = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('');
        frame.addEventListener('load', async () => {
            frame.axisLoaded = true;
            if (location.origin === EXTENSION_ORIGIN) return; // our own pages need no ticket
            const reply = await chrome.runtime.sendMessage({ action: 'AXIS_NEW_TICKET' }).catch(() => null);
            if (reply?.ticket) frame.contentWindow?.postMessage({ type: 'AXIS_TICKET', ticket: reply.ticket, key: frame.axisKey }, EXTENSION_ORIGIN);
        });
    }

    // Messages to our frames only once Axis's page has loaded in them. Before
    // that the frame still holds a blank page, and Chrome logs an error.
    function postToFrame(frame, message) {
        if (!frame || !frame.axisLoaded || !frame.contentWindow) return false;
        frame.contentWindow.postMessage({ ...message, key: frame.axisKey }, EXTENSION_ORIGIN);
        return true;
    }

    const triggerZone = document.createElement('div');
    triggerZone.id = 'arc-sidebar-hover-trigger';

    const drawer = document.createElement('div');
    drawer.id = 'arc-sidebar-drawer';
    drawer.style.cssText = `
        position: fixed;
        top: 12px;
        left: 12px;
        bottom: 12px;
        width: 270px;
        height: calc(100vh - 24px);
        z-index: 2147483645;
        display: none;
        border-radius: 18px;
        overflow: hidden;
        box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.12);
        transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.28s ease;
    `;

    const iframe = document.createElement('iframe');
    vouchFor(iframe);
    iframe.setAttribute('allowtransparency', 'true');
    iframe.src = chrome.runtime.getURL('sidebar.html');
    iframe.style.cssText = `
        width: 100%;
        height: 100%;
        border: none;
        border-radius: 18px;
        background: transparent;
        display: block;
    `;
    drawer.appendChild(iframe);

    // INJECT FLOATING THEME EDITOR
    const themeDrawer = document.createElement('div');
    themeDrawer.id = 'arc-theme-editor-drawer';
    themeDrawer.style.cssText = "position: fixed; top: 24px; left: 296px; width: 340px; height: 520px; z-index: 2147483647; display: none; border-radius: 16px; box-shadow: 0 12px 48px rgba(0,0,0,0.4); opacity: 0; transition: opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1), transform 0.35s cubic-bezier(0.16, 1, 0.3, 1); transform: translateX(-20px);";

    const themeIframe = document.createElement('iframe');
    vouchFor(themeIframe);
    themeIframe.src = chrome.runtime.getURL('theme-editor.html');
    themeIframe.style.cssText = "width: 100%; height: 100%; border: none; border-radius: 16px;";
    themeDrawer.appendChild(themeIframe);

    // INJECT FLOATING MANAGE SPACES OVERLAY
    const manageDrawer = document.createElement('div');
    manageDrawer.id = 'arc-manage-spaces-drawer';
    manageDrawer.style.cssText = "position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 2147483646; display: none; opacity: 0; transform: scale(0.98); transition: opacity 0.28s cubic-bezier(0.16, 1, 0.3, 1), transform 0.28s cubic-bezier(0.16, 1, 0.3, 1); pointer-events: none;";

    const manageIframe = document.createElement('iframe');
    vouchFor(manageIframe);
    manageIframe.addEventListener('load', () => {
        if (manageDrawer.style.display === 'block') postToFrame(manageIframe, { type: 'AXIS_MANAGE_VISIBILITY', visible: true, section: manageSection });
    });
    manageIframe.src = chrome.runtime.getURL('manage.html');
    manageIframe.style.cssText = "width: 100%; height: 100%; border: none; background: transparent;";
    manageDrawer.appendChild(manageIframe);

    document.documentElement.appendChild(triggerZone);
    document.documentElement.appendChild(drawer);
    document.documentElement.appendChild(themeDrawer);
    document.documentElement.appendChild(manageDrawer);

    let closeIntentTimeout = null;
    let hoverIntentTimeout = null;

    function showSidebar(instant = false) {
        clearTimeout(closeIntentTimeout);

        if (manageDrawer.style.display !== 'none' && manageDrawer.style.opacity === '1') return;

        if (drawer.style.display === 'none') {
            drawer.style.display = 'block';
            void drawer.offsetHeight;
        }

        if (instant) {
            drawer.classList.remove('has-transition');
            drawer.classList.add('visible');
        } else {
            drawer.classList.add('has-transition');
            void drawer.offsetHeight;
            drawer.classList.add('visible');
        }
    }

    function hideBothSmoothly() {
        drawer.classList.add('has-transition');
        drawer.classList.remove('visible');

        if (themeDrawer.style.display !== 'none') {
            themeDrawer.style.opacity = '0';
            themeDrawer.style.transform = 'translateX(-20px)';
        }

        setTimeout(() => {
            if (!drawer.classList.contains('visible')) drawer.style.display = 'none';
            if (themeDrawer.style.opacity === '0') themeDrawer.style.display = 'none';
        }, 350);
    }

    // Opened with the keyboard shortcut: stays open until the shortcut, Esc,
    // or a click elsewhere on the page closes it
    let keyboardOpen = false;
    let mouseInDrawer = false;
    let stepHideTimeout = null;

    function scheduleHide() {
        mouseInDrawer = false;
        if (keyboardOpen) return;
        if (drawer.classList.contains('pinned')) {
            if (themeDrawer.style.display !== 'none') {
                themeDrawer.style.opacity = '0';
                themeDrawer.style.transform = 'translateX(-20px)';
                setTimeout(() => { if (themeDrawer.style.opacity === '0') themeDrawer.style.display = 'none'; }, 350);
            }
            return;
        }

        clearTimeout(closeIntentTimeout);
        closeIntentTimeout = setTimeout(() => {
            hideBothSmoothly();
        }, 150);
    }

    let manageSection = 'spaces';

    function openManageSpaces(section) {
        manageSection = section === 'shortcuts' ? 'shortcuts' : 'spaces';
        drawer.classList.remove('visible');
        drawer.style.display = 'none';

        if (themeDrawer.style.display !== 'none') {
            themeDrawer.style.opacity = '0';
            themeDrawer.style.display = 'none';
        }

        manageDrawer.style.display = 'block';
        manageDrawer.style.pointerEvents = 'auto';
        void manageDrawer.offsetHeight;
        manageDrawer.style.opacity = '1';
        manageDrawer.style.transform = 'scale(1)';
        // Image/video themes there only load while it's open
        postToFrame(manageIframe, { type: 'AXIS_MANAGE_VISIBILITY', visible: true, section: manageSection });
    }

    function closeManageSpaces() {
        manageDrawer.style.opacity = '0';
        manageDrawer.style.transform = 'scale(0.98)';
        manageDrawer.style.pointerEvents = 'none';

        postToFrame(manageIframe, { type: 'AXIS_MANAGE_VISIBILITY', visible: false });

        setTimeout(async () => {
            manageDrawer.style.display = 'none';
            const { isPinned } = await chrome.storage.local.get({ isPinned: false });
            if (isPinned) {
                drawer.style.display = 'block';
                drawer.classList.add('pinned', 'visible');
            }
        }, 280);
    }

    document.addEventListener('mousedown', (e) => {
        if (!drawer.contains(e.target) && !themeDrawer.contains(e.target) && !triggerZone.contains(e.target)) {
            clearTimeout(closeIntentTimeout);
            keyboardOpen = false;

            if (drawer.classList.contains('pinned')) {
                if (themeDrawer.style.display !== 'none') {
                    themeDrawer.style.opacity = '0';
                    themeDrawer.style.transform = 'translateX(-20px)';
                    setTimeout(() => { if (themeDrawer.style.opacity === '0') themeDrawer.style.display = 'none'; }, 350);
                }
            } else {
                hideBothSmoothly();
            }
        }
    });

    triggerZone.addEventListener('mouseenter', () => hoverIntentTimeout = setTimeout(() => showSidebar(false), 120));
    triggerZone.addEventListener('mouseleave', () => clearTimeout(hoverIntentTimeout));

    drawer.addEventListener('mouseenter', () => { mouseInDrawer = true; clearTimeout(closeIntentTimeout); clearTimeout(hoverIntentTimeout); clearTimeout(stepHideTimeout); });
    drawer.addEventListener('mouseleave', scheduleHide);

    themeDrawer.addEventListener('mouseenter', () => { clearTimeout(closeIntentTimeout); clearTimeout(hoverIntentTimeout); });
    themeDrawer.addEventListener('mouseleave', scheduleHide);

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            clearTimeout(hoverIntentTimeout);
            clearTimeout(closeIntentTimeout);
            if (!drawer.classList.contains('pinned')) {
                drawer.classList.remove('has-transition');
                drawer.classList.remove('visible');
                drawer.style.display = 'none';

                themeDrawer.style.opacity = '0';
                themeDrawer.style.display = 'none';
            }
        }
    });

    // SECURITY: content scripts share window "message" events with the web page,
    // so the page itself could post { type: 'TOGGLE_PIN' } etc. Only act on
    // messages whose sender is one of the iframes we created ourselves.
    const trustedFrames = [iframe, themeIframe, manageIframe];

    // On Axis's own pages (the Axis New Tab page) every script is ours, so the
    // page itself may talk to us too. On normal websites this is always false.
    const IS_AXIS_PAGE = location.origin === EXTENSION_ORIGIN;

    function isFromOwnFrame(event) {
        if (event.origin !== EXTENSION_ORIGIN) return false;
        // On Axis's own pages there's no website content, so anything from our
        // origin is ours (e.g. the theme panel embedded in the Axis New Tab page)
        if (IS_AXIS_PAGE) return true;
        return trustedFrames.some(frame => frame && frame.contentWindow && frame.contentWindow === event.source);
    }

    // =========================================================
    // VIDEO THEMES: tell the sidebar when it's actually on screen,
    // so a video background only plays while you can see it.
    // =========================================================
    let lastSidebarVisible = null;

    function reportSidebarVisibility() {
        const visible = document.visibilityState === 'visible' &&
            drawer.style.display !== 'none' &&
            (drawer.classList.contains('visible') || drawer.classList.contains('pinned'));
        if (visible === lastSidebarVisible || !iframe.axisLoaded) return;
        lastSidebarVisible = visible;
        postToFrame(iframe, { type: 'AXIS_SIDEBAR_VISIBILITY', visible });
    }

    new MutationObserver(reportSidebarVisibility).observe(drawer, { attributes: true, attributeFilter: ['class', 'style'] });
    document.addEventListener('visibilitychange', reportSidebarVisibility);
    iframe.addEventListener('load', () => {
        lastSidebarVisible = null;
        reportSidebarVisibility();
    });

    // =========================================================
    // AREA SELECTION WINDOW for image/video themes (full-screen overlay)
    // =========================================================
    let cropperWrap = null;
    let cropperFrame = null;

    function openMediaCropper(data) {
        if (cropperWrap || !data?.mediaId) return;
        const target = ['ntp', 'ntp-match'].includes(data.target) ? data.target : 'sidebar';
        // Shape of the area being filled: the hover sidebar (270px wide) or this screen
        const aspect = target !== 'sidebar'
            ? window.innerWidth / window.innerHeight
            : 270 / Math.max(300, window.innerHeight - 24);
        const query = new URLSearchParams({
            media: String(data.mediaId),
            target,
            space: String(data.spaceId || ''),
            aspect: aspect.toFixed(4),
            fresh: data.fresh ? '1' : '0'
        });

        cropperWrap = document.createElement('div');
        cropperWrap.id = 'axis-media-cropper';
        cropperWrap.style.cssText = `
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            backdrop-filter: blur(14px);
            -webkit-backdrop-filter: blur(14px);
        `;
        cropperFrame = document.createElement('iframe');
        vouchFor(cropperFrame);
        cropperFrame.setAttribute('allowtransparency', 'true');
        cropperFrame.style.cssText = 'width: 100%; height: 100%; border: none; background: transparent; display: block; color-scheme: normal;';
        cropperFrame.src = chrome.runtime.getURL('media-cropper.html') + '?' + query.toString();
        cropperFrame.addEventListener('load', () => cropperFrame && cropperFrame.focus());
        cropperWrap.appendChild(cropperFrame);
        document.documentElement.appendChild(cropperWrap);
        trustedFrames.push(cropperFrame);
    }

    function closeMediaCropper(saved, target) {
        if (!cropperWrap) return;
        const idx = trustedFrames.indexOf(cropperFrame);
        if (idx !== -1) trustedFrames.splice(idx, 1);
        cropperWrap.remove();
        cropperWrap = null;
        cropperFrame = null;
        // Show the result straight away
        if (saved && target === 'sidebar') showSidebar(true);
    }

    window.addEventListener('message', (event) => {
        if (!isFromOwnFrame(event)) return;

        if (event.data?.type === 'TOGGLE_PIN') {
            const pinState = event.data.isPinned;
            if (pinState) {
                drawer.style.display = 'block';
                void drawer.offsetHeight;
                drawer.classList.add('pinned');
            } else {
                drawer.classList.remove('pinned');
                scheduleHide();
            }
            chrome.storage.local.set({ isPinned: pinState });
        }

        if (event.data?.type === 'TOGGLE_THEME_EDITOR') {
            if (themeDrawer.style.display === 'none') {
                themeDrawer.style.display = 'block';
                void themeDrawer.offsetHeight;
                themeDrawer.style.opacity = '1';
                themeDrawer.style.transform = 'translateX(0)';
            } else {
                themeDrawer.style.opacity = '0';
                themeDrawer.style.transform = 'translateX(-20px)';
                setTimeout(() => { if (themeDrawer.style.opacity === '0') themeDrawer.style.display = 'none'; }, 350);
            }
        }

        if (event.data?.type === 'OPEN_MANAGE_SPACES') {
            openManageSpaces(event.data.section);
        }

        if (event.data?.type === 'AXIS_SIDEBAR_ESCAPE' && event.source === iframe.contentWindow && keyboardOpen) {
            hideFromKeyboard();
        }

        if (event.data?.type === 'CLOSE_MANAGE_SPACES') {
            closeManageSpaces();
        }

        if (event.data?.type === 'OPEN_MEDIA_CROPPER') {
            openMediaCropper(event.data);
        }

        if (event.data?.type === 'AXIS_CROPPER_CLOSE' && cropperFrame && event.source === cropperFrame.contentWindow) {
            closeMediaCropper(Boolean(event.data.saved), event.data.target);
        }

        if (event.data?.type === 'THEME_UPDATED' || event.data?.type === 'UPDATE_THEME') {
            postToFrame(iframe, { type: 'THEME_UPDATED' });
        }
    });

    function isSidebarShown() {
        return drawer.style.display !== 'none' &&
            (drawer.classList.contains('visible') || drawer.classList.contains('pinned'));
    }

    function hideFromKeyboard() {
        keyboardOpen = false;
        if (drawer.classList.contains('pinned')) {
            drawer.classList.remove('pinned');
            chrome.storage.local.set({ isPinned: false });
        }
        hideBothSmoothly();
        if (document.activeElement === iframe) iframe.blur();
    }

    function toggleSidebarFromKeyboard() {
        clearTimeout(stepHideTimeout);
        if (isSidebarShown() && (keyboardOpen || drawer.classList.contains('pinned') || mouseInDrawer)) {
            hideFromKeyboard();
        } else {
            keyboardOpen = true;
            showSidebar(false);
            iframe.focus();
        }
    }

    // Switching spaces from the keyboard shows the sidebar for a moment
    function stepSpace(step) {
        postToFrame(iframe, { type: 'AXIS_SPACE_STEP', step });
        if (isSidebarShown()) return;
        showSidebar(false);
        clearTimeout(stepHideTimeout);
        stepHideTimeout = setTimeout(() => {
            if (!keyboardOpen && !mouseInDrawer && !drawer.classList.contains('pinned')) hideBothSmoothly();
        }, 1400);
    }

    document.addEventListener('keydown', (e) => {
        if (e.isTrusted && e.key === 'Escape' && keyboardOpen) hideFromKeyboard();
    }, true);

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === 'SHOW_SIDEBAR') {
            showSidebar(true);
            sendResponse({ done: true });
        }
        if (msg.action === 'AXIS_TOGGLE_SIDEBAR') {
            toggleSidebarFromKeyboard();
            sendResponse({ done: true });
        }
        if (msg.action === 'AXIS_SPACE_STEP') {
            stepSpace(msg.step > 0 ? 1 : -1);
            sendResponse({ done: true });
        }
    });

    const { isPinned } = await chrome.storage.local.get({ isPinned: false });
    if (isPinned) {
        drawer.style.display = 'block';
        drawer.classList.remove('has-transition');
        drawer.classList.add('pinned');
    }

    // =========================================================
    // ARC COMMAND BAR (NEW TAB / OMNIBAR PALETTE)
    // ---------------------------------------------------------
    // SECURITY: the bar's UI (input + history/bookmark suggestions) lives in
    // command-bar.html inside an extension iframe. The page only gets this empty
    // backdrop and the iframe element; it cannot read what's inside it.
    // The iframe is created lazily on first use so idle tabs don't pay for it.
    // =========================================================
    const commandBarBackdrop = document.createElement('div');
    commandBarBackdrop.id = 'arc-command-bar-backdrop';
    commandBarBackdrop.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.35);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        z-index: 2147483647;
        display: none;
        align-items: flex-start;
        justify-content: center;
        padding-top: 16vh;
        box-sizing: border-box;
    `;
    document.documentElement.appendChild(commandBarBackdrop);

    let cmdIframe = null;
    let cmdIframeReady = null;

    function ensureCommandBarFrame() {
        if (cmdIframeReady) return cmdIframeReady;

        cmdIframe = document.createElement('iframe');
        vouchFor(cmdIframe);
        cmdIframe.setAttribute('allowtransparency', 'true');
        cmdIframe.style.cssText = `
            width: min(640px, calc(100vw - 32px));
            height: 94px;
            border: none;
            border-radius: 18px;
            background: transparent;
            display: block;
            box-shadow: 0 28px 70px rgba(0, 0, 0, 0.5), 0 4px 16px rgba(0, 0, 0, 0.2);
            color-scheme: normal;
        `;
        cmdIframeReady = new Promise((resolve) => {
            cmdIframe.addEventListener('load', resolve, { once: true });
        });
        cmdIframe.src = chrome.runtime.getURL('command-bar.html');
        commandBarBackdrop.appendChild(cmdIframe);
        trustedFrames.push(cmdIframe);
        return cmdIframeReady;
    }

    async function openCommandBar(initialQuery = '') {
        commandBarBackdrop.style.display = 'flex';
        await ensureCommandBarFrame();
        cmdIframe.focus();
        cmdIframe.contentWindow.postMessage({
            type: 'AXIS_CMD_OPEN',
            key: cmdIframe.axisKey,
            initialQuery: typeof initialQuery === 'string' ? initialQuery.slice(0, 200) : ''
        }, EXTENSION_ORIGIN);
    }

    function closeCommandBar() {
        commandBarBackdrop.style.display = 'none';
        if (cmdIframe && document.activeElement === cmdIframe) cmdIframe.blur();
    }

    commandBarBackdrop.addEventListener('mousedown', (e) => {
        if (e.target === commandBarBackdrop) closeCommandBar();
    });

    window.addEventListener('message', (event) => {
        if (!isFromOwnFrame(event)) return;

        // "+ New Tab" in the sidebar (or the Axis New Tab search box) asks us to open the bar
        if (event.data?.type === 'OPEN_COMMAND_BAR') {
            openCommandBar(event.data.initialQuery || '');
            return;
        }

        // Signals from the command bar iframe itself
        if (cmdIframe && event.source === cmdIframe.contentWindow) {
            if (event.data?.type === 'AXIS_CMD_CLOSE') {
                closeCommandBar();
            } else if (event.data?.type === 'AXIS_CMD_RESIZE') {
                const h = Number(event.data.height);
                if (Number.isFinite(h) && h > 0) {
                    cmdIframe.style.height = Math.min(h, window.innerHeight * 0.8) + 'px';
                }
            }
        }
    });

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === 'OPEN_COMMAND_BAR') {
            openCommandBar();
            sendResponse({ done: true });
        }
    });

    // On the Axis New Tab page the command bar is the main thing you use,
    // so load it up front for an instant first open.
    if (IS_AXIS_PAGE) ensureCommandBarFrame();

    // =========================================================
    // PEEK: a panel over the page showing another page (opened from
    // the right-click menu). The panel is an Axis page, so this page
    // can't read or change what's inside it.
    // =========================================================
    let peekOverlay = null;

    // ---------------------------------------------------------
    // Peek animation (like Arc): the panel springs out of the link you
    // right-clicked, and shrinks back into it when it closes. Without a link
    // to grow from (a link inside an embedded frame), it grows from the middle.
    // ---------------------------------------------------------
    let peekSource = null; // { link, x, y, at } from the last right-click

    document.addEventListener('contextmenu', (e) => {
        if (!isCurrentCopy()) return;
        const path = e.composedPath ? e.composedPath() : [e.target];
        const link = path.find(n => n && n.tagName === 'A' && n.href) || null;
        peekSource = { link, x: e.clientX, y: e.clientY, at: Date.now() };
    }, true);

    const reducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // ---------------------------------------------------------
    // Press and hold a link to open it in a Peek. A ring fills around the
    // pointer while you hold; moving the mouse (dragging the link, selecting
    // text) or letting go early cancels it, so normal clicks are unchanged.
    // ---------------------------------------------------------
    // How a link opens in Peek, from Manage Spaces > Shortcuts:
    //   "enter" (default): point at a link and press the Peek key (Enter)
    //   "hold": press and hold the link
    const PEEK_ENTER = { code: 'Enter', key: 'Enter', meta: false, ctrl: false, alt: false, shift: false };
    let peekMode = 'enter';
    let peekKey = PEEK_ENTER;
    const loadPeekSettings = () => {
        chrome.storage.local.get({ peekTrigger: 'enter', peekKey: null }).then(data => {
            peekMode = data.peekTrigger === 'hold' ? 'hold' : 'enter';
            const k = data.peekKey;
            peekKey = k && typeof k === 'object' && typeof k.code === 'string' && k.code
                ? { code: k.code, key: String(k.key || ''), meta: !!k.meta, ctrl: !!k.ctrl, alt: !!k.alt, shift: !!k.shift }
                : PEEK_ENTER;
        }).catch(() => { });
    };
    const isPeekKey = (e) => e.code === peekKey.code && !!e.metaKey === peekKey.meta && !!e.ctrlKey === peekKey.ctrl &&
        !!e.altKey === peekKey.alt && !!e.shiftKey === peekKey.shift;
    loadPeekSettings();
    try {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && (changes.peekTrigger || changes.peekKey)) {
                loadPeekSettings();
                cancelHold();
            }
        });
    } catch { }

    // Your own Axis shortcuts on this page (set in Manage Spaces > Shortcuts)
    if (typeof AxisShortcuts !== 'undefined') AxisShortcuts.listen(AxisShortcuts.runInBackground);

    const HOLD_MS = 500;        // how long to hold
    const HOLD_RING_MS = 120;   // the ring appears after this (no flicker on normal clicks)
    const HOLD_MOVE_PX = 6;     // more movement than this cancels
    let hold = null;
    let holdRing = null;
    let swallowClick = false;

    function peekableLink(e) {
        const path = e.composedPath ? e.composedPath() : [e.target];
        const link = path.find(n => n && n.tagName === 'A' && n.href);
        if (!link || link.hasAttribute('download') || link.isContentEditable) return null;
        let url;
        try {
            url = new URL(link.href, location.href);
        } catch {
            return null;
        }
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
        // A jump to another spot on this same page
        if (url.hash && url.href.split('#')[0] === location.href.split('#')[0]) return null;
        return { link, url: url.href };
    }

    function removeHoldRing(pop) {
        const ring = holdRing;
        holdRing = null;
        if (!ring) return;
        if (pop && !reducedMotion() && ring.animate) {
            ring.animate([{ transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
                { transform: 'translate(-50%, -50%) scale(1.6)', opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' });
            setTimeout(() => ring.remove(), 190);
        } else {
            ring.remove();
        }
    }

    function showHoldRing() {
        if (!hold) return;
        const ring = document.createElement('div');
        ring.id = 'axis-hold-ring';
        ring.setAttribute('aria-hidden', 'true');
        ring.style.setProperty('left', hold.x + 'px', 'important');
        ring.style.setProperty('top', hold.y + 'px', 'important');
        ring.style.setProperty('--axis-hold-ms', (HOLD_MS - HOLD_RING_MS) + 'ms');
        ring.innerHTML = '<svg viewBox="0 0 32 32"><circle class="axis-hold-track" cx="16" cy="16" r="12"></circle><circle class="axis-hold-fill" cx="16" cy="16" r="12"></circle></svg>';
        ring.setAttribute('popover', 'manual');
        document.documentElement.appendChild(ring);
        try { ring.showPopover(); } catch { }
        holdRing = ring;
    }

    // A leftover copy of an older Axis (in a tab that was open during an
    // update) can't open Peeks any more, and doesn't hear setting changes:
    // don't let it show its ring either. Removed before it's ever drawn.
    new MutationObserver((records) => {
        if (!isCurrentCopy()) return;
        for (const record of records) {
            for (const node of record.addedNodes) {
                if (node.id === 'axis-hold-ring' && node !== holdRing) node.remove();
            }
        }
    }).observe(document.documentElement, { childList: true });

    function cancelHold() {
        if (!hold) return;
        clearTimeout(hold.timer);
        clearTimeout(hold.ringTimer);
        hold = null;
        removeHoldRing(false);
    }

    function finishHold() {
        const h = hold;
        hold = null;
        if (!h || peekOverlay) return removeHoldRing(false);
        removeHoldRing(true);
        // Letting go now mustn't also follow the link
        swallowClick = true;
        // The Peek grows out of this link
        peekSource = { link: h.link, x: h.x, y: h.y, at: Date.now() };
        chrome.runtime.sendMessage({ action: 'PEEK_LINK', url: h.url }).catch(() => { });
    }

    window.addEventListener('pointerdown', (e) => {
        swallowClick = false;
        cancelHold();
        if (peekMode !== 'hold' || !isCurrentCopy()) return;
        if (!e.isTrusted || e.button !== 0 || (e.pointerType !== 'mouse' && e.pointerType !== 'pen')) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || peekOverlay) return;
        const target = peekableLink(e);
        if (!target) return;
        hold = {
            ...target,
            x: e.clientX,
            y: e.clientY,
            timer: setTimeout(finishHold, HOLD_MS),
            ringTimer: setTimeout(showHoldRing, HOLD_RING_MS)
        };
    }, true);

    window.addEventListener('pointermove', (e) => {
        if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_MOVE_PX) cancelHold();
    }, true);

    ['pointerup', 'pointercancel', 'dragstart', 'blur'].forEach(type => window.addEventListener(type, cancelHold, true));
    document.addEventListener('scroll', cancelHold, true);
    document.addEventListener('visibilitychange', cancelHold);

    // ---------------------------------------------------------
    // Point at a link and press Enter (or your Peek key) to open it in Peek.
    // Never while typing, and never when the keyboard is on a different
    // button or link (Enter keeps doing what it always did there).
    // ---------------------------------------------------------
    let hoveredLink = null; // { link, url, x, y }
    // Did you move the keyboard onto something with Tab (then Enter should
    // press it), or did a mouse click leave it focused (then it shouldn't)?
    let focusFromTab = false;
    window.addEventListener('keydown', (e) => { if (e.key === 'Tab') focusFromTab = true; }, true);
    window.addEventListener('pointerdown', () => { focusFromTab = false; }, true);

    document.addEventListener('pointerover', (e) => {
        if (!e.isTrusted || e.pointerType === 'touch') return;
        const target = peekableLink(e);
        hoveredLink = target ? { ...target, x: e.clientX, y: e.clientY } : null;
    }, true);
    document.addEventListener('pointermove', (e) => {
        if (hoveredLink && e.isTrusted) {
            hoveredLink.x = e.clientX;
            hoveredLink.y = e.clientY;
        }
    }, { capture: true, passive: true });
    document.documentElement.addEventListener('pointerleave', () => { hoveredLink = null; });
    window.addEventListener('blur', () => { hoveredLink = null; });

    window.addEventListener('keydown', (e) => {
        if (peekMode !== 'enter' || !e.isTrusted || e.repeat || e.isComposing || peekOverlay || !isCurrentCopy()) return;
        if (!isPeekKey(e)) return;
        const hovered = hoveredLink;
        if (!hovered || !hovered.link.isConnected || !hovered.link.matches(':hover')) return;
        // Typing, or you've moved the keyboard onto some other control with
        // Tab (Enter should press that): leave the key alone. Focus that a
        // mouse click left behind doesn't count.
        let active = document.activeElement;
        while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
        if (active && active !== document.body && active !== document.documentElement && active !== hovered.link) {
            if (active.isContentEditable || active.matches('input, textarea, select, [role="textbox"], [role="combobox"], iframe')) return;
            if (focusFromTab) return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        peekSource = { link: hovered.link, x: hovered.x, y: hovered.y, at: Date.now() };
        chrome.runtime.sendMessage({ action: 'PEEK_LINK', url: hovered.url }).catch(() => { });
    }, true);

    window.addEventListener('click', (e) => {
        if (!swallowClick || !isCurrentCopy()) return;
        swallowClick = false;
        e.preventDefault();
        e.stopImmediatePropagation();
    }, true);

    // Where the panel grows from: the link (if it's still on screen), else the
    // point you right-clicked; relative to the panel's own centre
    function peekStartPoint(panelBox) {
        const src = peekSource && Date.now() - peekSource.at < 60000 ? peekSource : null;
        if (!src) return null;
        let x = src.x;
        let y = src.y;
        let w = 0;
        if (src.link && src.link.isConnected) {
            const r = src.link.getBoundingClientRect();
            if (r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth) {
                x = r.left + r.width / 2;
                y = r.top + r.height / 2;
                w = r.width;
            }
        }
        if (!(x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight)) return null;
        return {
            dx: x - (panelBox.left + panelBox.width / 2),
            dy: y - (panelBox.top + panelBox.height / 2),
            // About the size of the link, but never a dot or half the screen
            scale: Math.min(0.3, Math.max(0.08, (w || 120) / panelBox.width))
        };
    }

    // A gentle spring (settles in ~0.5 s, overshoots by ~1.5%), as keyframes
    function springKeyframes(start) {
        const zeta = 0.8;
        const omega = 13;
        const wd = omega * Math.sqrt(1 - zeta * zeta);
        const steps = 36;
        const duration = 520;
        const frames = [];
        for (let i = 0; i <= steps; i++) {
            const t = (i / steps) * duration / 1000;
            const p = i === steps ? 1 : 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + (zeta * omega / wd) * Math.sin(wd * t));
            const scale = start.scale + (1 - start.scale) * p;
            frames.push({
                offset: i / steps,
                transform: `translate(${(start.dx * (1 - p)).toFixed(2)}px, ${(start.dy * (1 - p)).toFixed(2)}px) scale(${scale.toFixed(4)})`,
                opacity: Math.min(1, (i / steps) * 6)
            });
        }
        return { frames, duration };
    }

    function animatePeekOpen(overlay, panel) {
        if (reducedMotion() || !panel.animate) {
            const fade = panel.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 120 });
            if (fade) axisPeekAnimations.add(fade);
            return;
        }
        const box = panel.getBoundingClientRect();
        const start = peekStartPoint(box) || { dx: 0, dy: 24, scale: 0.9 };
        overlay.axisPeekStart = start;
        const { frames, duration } = springKeyframes(start);
        axisPeekAnimations.add(panel.animate(frames, { duration, easing: 'linear' }));
    }

    function animatePeekClose(overlay, panel) {
        if (reducedMotion() || !panel.animate) {
            return panel.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'forwards' });
        }
        // Back into the link if it's still where it was, otherwise just away
        const box = panel.getBoundingClientRect();
        const end = peekStartPoint(box) || { dx: 0, dy: 16, scale: 0.94 };
        const easing = 'cubic-bezier(0.55, 0, 0.75, 0.25)';
        panel.animate([
            { transform: 'translate(0px, 0px) scale(1)' },
            { transform: `translate(${end.dx}px, ${end.dy}px) scale(${end.scale})` }
        ], { duration: 230, easing, fill: 'forwards' });
        panel.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 0, offset: 1 }],
            { duration: 230, easing: 'linear', fill: 'forwards' });
    }

    // ---------------------------------------------------------
    // Guard the Peek. Axis lifts a site's X-Frame-Options so it can be shown
    // in a Peek, so the page underneath must not be able to use the Peek to
    // trick your clicks (clickjacking): covering it with its own layer, or
    // making it see-through, moving it or hiding it. A page layer shown over
    // it is pushed back under; anything else closes the Peek.
    // ---------------------------------------------------------
    let peekGuard = null;
    const axisPeekAnimations = new WeakSet(); // only Axis's own may be running on the Peek

    function peekTampered(overlay, panel) {
        if (!overlay.isConnected || panel.parentNode !== overlay) return 'removed';
        try {
            if (overlay.hasAttribute('popover') && !overlay.matches(':popover-open')) return 'hidden';
        } catch { /* no top layer here */ }
        if (document.fullscreenElement) return 'page went full screen';
        const o = getComputedStyle(overlay);
        if (o.display === 'none' || o.visibility !== 'visible' || o.opacity !== '1' || o.filter !== 'none' ||
            o.clipPath !== 'none' || o.mixBlendMode !== 'normal' || o.transform !== 'none' ||
            (o.maskImage && o.maskImage !== 'none') || (o.webkitMaskImage && o.webkitMaskImage !== 'none')) return 'restyled';
        const p = getComputedStyle(panel);
        if (p.display === 'none' || p.visibility !== 'visible' || p.filter !== 'none' || p.clipPath !== 'none' ||
            p.mixBlendMode !== 'normal' || (p.zoom && p.zoom !== '1') ||
            (p.maskImage && p.maskImage !== 'none') || (p.webkitMaskImage && p.webkitMaskImage !== 'none')) return 'restyled';
        // Page stylesheets can't animate the Peek (content.css), so any other
        // animation on it was started by the page's own script
        const running = [...panel.getAnimations(), ...overlay.getAnimations()];
        if (running.some(anim => !axisPeekAnimations.has(anim))) return 'restyled';
        // Once it has finished opening: fully solid, in place, and big
        if (!running.length) {
            if (p.opacity !== '1' || p.transform !== 'none') return 'restyled';
            const r = panel.getBoundingClientRect();
            if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1 ||
                r.width < Math.min(600, innerWidth * 0.5) || r.height < innerHeight * 0.5) return 'moved';
        }
        return null;
    }

    function startPeekGuard(overlay, panel) {
        stopPeekGuard();
        const guard = { overlay, raf: 0, raises: [] };
        const check = () => {
            if (peekGuard !== guard || peekOverlay !== overlay) return;
            const why = peekTampered(overlay, panel);
            if (why) {
                console.warn(`Axis closed the Peek: the page ${why === 'removed' || why === 'hidden' ? 'removed it' : why === 'page went full screen' ? 'went full screen over it' : 'changed how it looks'}.`);
                stopPeekGuard();
                closePeekOverlay(true);
                return;
            }
            guard.raf = requestAnimationFrame(check);
        };
        // A full-screen dialog from the page: everything else becomes unusable
        guard.dialogs = new MutationObserver((records) => {
            if (records.some(r => r.target.tagName === 'DIALOG' && r.target.matches(':modal'))) {
                console.warn('Axis closed the Peek: the page opened a dialog over it.');
                stopPeekGuard();
                closePeekOverlay(true);
            }
        });
        guard.dialogs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
        guard.raf = requestAnimationFrame(check);
        peekGuard = guard;
    }

    function stopPeekGuard() {
        if (!peekGuard) return;
        cancelAnimationFrame(peekGuard.raf);
        peekGuard.dialogs?.disconnect();
        peekGuard = null;
    }

    // The page shows its own layer (a popover): put the Peek back on top,
    // before it's drawn. A page that keeps doing it closes the Peek.
    window.addEventListener('beforetoggle', (e) => {
        if (!peekOverlay || !peekGuard || e.newState !== 'open' || !isCurrentCopy()) return;
        const target = e.target;
        if (target === peekOverlay || (target && target.id === 'axis-hold-ring')) return;
        const guard = peekGuard;
        queueMicrotask(() => {
            if (peekGuard !== guard || !peekOverlay) return;
            const now = Date.now();
            guard.raises = guard.raises.filter(t => now - t < 1000);
            guard.raises.push(now);
            if (guard.raises.length > 4) {
                console.warn('Axis closed the Peek: the page kept covering it.');
                stopPeekGuard();
                closePeekOverlay(true);
                return;
            }
            try {
                peekOverlay.hidePopover();
                peekOverlay.showPopover();
            } catch { /* checked again next frame */ }
        });
    }, true);

    function closePeekOverlay(tellBackground) {
        if (!peekOverlay) return;
        stopPeekGuard();
        const overlay = peekOverlay;
        peekOverlay = null;
        overlay.classList.remove('axis-peek-in');
        const panel = overlay.querySelector('#axis-peek-panel');
        if (panel) animatePeekClose(overlay, panel);
        setTimeout(() => overlay.remove(), 240);
        if (tellBackground) chrome.runtime.sendMessage({ action: 'AXIS_PEEK_CLOSED' }).catch(() => { });
    }

    function showPeekOverlay(frameUrl) {
        if (peekOverlay) {
            peekOverlay.remove();
            peekOverlay = null;
        }
        hideBothSmoothly();
        const overlay = document.createElement('div');
        overlay.id = 'axis-peek-overlay';
        const panel = document.createElement('iframe');
        panel.id = 'axis-peek-panel';
        panel.src = frameUrl;
        panel.title = 'Peek';
        panel.allow = 'fullscreen; autoplay; encrypted-media; picture-in-picture; clipboard-write';
        overlay.appendChild(panel);
        // Clicking the dimmed page around the panel closes it
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay && e.isTrusted) closePeekOverlay(true);
        });
        // In the browser's top layer (like a full-screen video or a dialog),
        // attached outside <body>: a page's own styles (a transform, zoom or
        // "contain" on its body, z-index stacks, overflow) can't move, clip or
        // cover the Peek. Older browsers just get a fixed overlay on top.
        overlay.setAttribute('popover', 'manual');
        // A page that zooms its whole <html> would zoom the Peek too: undo it
        const pageZoom = parseFloat(getComputedStyle(document.documentElement).zoom);
        if (pageZoom > 0 && Math.abs(pageZoom - 1) > 0.001) overlay.style.setProperty('zoom', String(1 / pageZoom), 'important');
        document.documentElement.appendChild(overlay);
        try {
            overlay.showPopover();
        } catch { /* no top layer: the fixed overlay still works on most pages */ }
        peekOverlay = overlay;
        animatePeekOpen(overlay, panel);
        startPeekGuard(overlay, panel);
        requestAnimationFrame(() => overlay.classList.add('axis-peek-in'));
        panel.focus();
    }

    // The Peek's own close button / Esc: start closing right away. Only the
    // Peek frame Axis made can ask (not the site shown inside it).
    window.addEventListener('message', (e) => {
        if (!peekOverlay || e.data?.type !== 'AXIS_PEEK_CLOSE_NOW' || e.origin !== EXTENSION_ORIGIN) return;
        const panel = peekOverlay.querySelector('#axis-peek-panel');
        if (!panel || e.source !== panel.contentWindow) return;
        closePeekOverlay(false); // the Peek frame tells Axis itself
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && peekOverlay) {
            e.stopPropagation();
            closePeekOverlay(true);
        }
    }, true);

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === 'AXIS_SHOW_PEEK' && typeof msg.frameUrl === 'string' &&
            msg.frameUrl.startsWith(chrome.runtime.getURL('peek.html'))) {
            showPeekOverlay(msg.frameUrl);
            sendResponse({ done: true });
        }
        if (msg.action === 'AXIS_CLOSE_PEEK') {
            closePeekOverlay(false);
            sendResponse({ done: true });
        }
    });
})();