const colorPickers = [
    document.getElementById("color-picker-1"),
    document.getElementById("color-picker-2"),
    document.getElementById("color-picker-3")
];
const colorNodes = [
    document.getElementById("node-1"),
    document.getElementById("node-2"),
    document.getElementById("node-3")
];
const selectionRing = document.getElementById("selection-ring");
const addBtn = document.getElementById("add-node-btn");
const removeBtn = document.getElementById("remove-node-btn");
const fontBtn = document.getElementById("font-btn");
const fontDropdown = document.getElementById("font-dropdown");
const fontOptions = document.querySelectorAll(".font-option");
const presetCircles = document.querySelectorAll(".theme-preset-circle");

const mediaCircle = document.getElementById("media-circle");
const mediaCirclePreview = document.getElementById("media-circle-preview");
const mediaFileInput = document.getElementById("media-file-input");
const mediaCard = document.getElementById("media-card");
const mediaPreviewBox = document.getElementById("media-preview");
const mediaKindLabel = document.getElementById("media-kind");
const mediaStatus = document.getElementById("media-status");
const canvasArea = document.querySelector(".canvas-area");
const boardPaint = document.getElementById("board-paint");
const nodeCaptions = [1, 2, 3].map(n => document.getElementById("caption-" + n));
const arrangements = document.getElementById("arrangements");
const arrangementsRow = document.getElementById("arrangements-row");
const swatchesRow = document.querySelector(".presets-row");

let selectedNodeIndex = 0;
let sheetIndex = null; // which dot the colour palette is editing (null = closed)

// This panel edits either the active space's sidebar theme (default) or,
// with ?target=ntp, the new tab page's own theme (embedded in the new tab panel).
const EDIT_TARGET = new URLSearchParams(location.search).get("target") === "ntp" ? "ntp" : "sidebar";
const IS_NTP = EDIT_TARGET === "ntp";
if (IS_NTP) {
    document.documentElement.classList.add("embedded");
    const hint = document.querySelector(".media-hint");
    if (hint) hint.textContent = "Only your new tab page uses it. Your sidebar keeps its own theme.";
}

// New tab in "Match sidebar" mode
function isNtpMatching() {
    return IS_NTP && AxisNtpTheme.read().mode !== "own";
}

// The active space's colour theme (without its sidebar image/video), used to
// show what "Match sidebar" is matching, and as the starting point when you
// edit from there.
function activeSpaceThemeCopy() {
    let spaces = [];
    try {
        spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    } catch { }
    const activeId = localStorage.getItem("activeSpaceId");
    const space = spaces.find(s => String(s.id) === String(activeId)) || spaces[0];
    const config = JSON.parse(JSON.stringify((space && space.themeConfig) || {}));
    delete config.media;
    config.theme = config.theme || "custom";
    config.font = config.font || "default";
    if (!Array.isArray(config.colors) || !config.colors.length) config.colors = ["#101a14", "#1f8a55"];
    if (!Array.isArray(config.customColors) || !config.customColors.length) config.customColors = [...config.colors];
    return config;
}

// Picking colours switches this space back from an image/video theme
// (the file is kept, so clicking the image circle turns it back on)
function turnOffMedia(c) {
    if (c.media) c.media.enabled = false;
}

const presetColorMap = {
    "default": ["#1e1e2e"],
    "ocean": ["#102238", "#1686a3", "#041e2e"],
    "sunset": ["#271428", "#f43f5e", "#facc15"],
    "Forest Mint": ["#2a3a2d", "#86c99d", "#4ade80"],
    "Cyber Neon": ["#1a1a2e", "#a78bfa", "#14b8a6"]
};

// Safe space retriever with complete fallbacks
function getActiveSpace() {
    if (IS_NTP) {
        const ntp = AxisNtpTheme.read();
        if (ntp.mode !== "own") {
            // Matching: show the sidebar's colours (the image circle still shows the
            // new tab's own image/video, if it has one, so you can switch to it)
            return { id: "__ntp__", name: "New tab", themeConfig: { ...activeSpaceThemeCopy(), media: ntp.own.media } };
        }
        return { id: "__ntp__", name: "New tab", themeConfig: ntp.own };
    }

    let spaces = [];
    try {
        spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    } catch (e) {}

    const activeId = localStorage.getItem("activeSpaceId");
    let space = spaces.find(s => String(s.id) === String(activeId)) || spaces[0];

    // Seed default space if completely uninitialized
    if (!space) {
        space = {
            id: "space-1",
            name: "Space 1",
            themeConfig: {
                theme: "custom",
                colors: ["#101a14", "#1f8a55"],
                customColors: ["#101a14", "#1f8a55"],
                font: "default"
            }
        };
        spaces = [space];
        localStorage.setItem("spaces", JSON.stringify(spaces));
        localStorage.setItem("activeSpaceId", "space-1");
    }

    if (!space.themeConfig) {
        space.themeConfig = {
            theme: "custom",
            colors: ["#101a14", "#1f8a55"],
            customColors: ["#101a14", "#1f8a55"],
            font: "default"
        };
    }

    if (!Array.isArray(space.themeConfig.colors) || space.themeConfig.colors.length === 0) {
        space.themeConfig.colors = ["#101a14", "#1f8a55"];
    }

    if (!Array.isArray(space.themeConfig.customColors) || space.themeConfig.customColors.length === 0) {
        space.themeConfig.customColors = [...space.themeConfig.colors];
    }

    return space;
}

function updateActiveTheme(modifierFunc) {
    if (IS_NTP) {
        // Any change here means "use my own new tab theme" (not Match sidebar)
        const ntp = AxisNtpTheme.read();
        if (ntp.mode !== "own") {
            // You were looking at the sidebar's colours: start your own theme from them
            const ownMedia = ntp.own.media;
            ntp.own = activeSpaceThemeCopy();
            if (ownMedia) ntp.own.media = { ...ownMedia, enabled: false };
        }
        modifierFunc(ntp.own);
        ntp.mode = "own";
        AxisNtpTheme.write(ntp);
        loadUI();
        return;
    }

    const spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    const activeId = localStorage.getItem("activeSpaceId");
    let space = spaces.find(s => String(s.id) === String(activeId)) || spaces[0];

    if (!space) return;

    if (!space.themeConfig) {
        space.themeConfig = { theme: "custom", colors: ["#101a14", "#1f8a55"], customColors: ["#101a14", "#1f8a55"], font: "default" };
    }

    modifierFunc(space.themeConfig);

    localStorage.setItem("spaces", JSON.stringify(spaces));
    window.dispatchEvent(new Event("storage"));

    // Inform parent sidebar frame immediately
    try {
        if (window.parent) {
            window.parent.postMessage({ type: "THEME_UPDATED" }, "*");
        }
    } catch (e) {}

    loadUI();
}

function selectNode(index) {
    const config = getActiveSpace().themeConfig || { colors: [] };
    if (index >= config.colors.length) index = Math.max(0, config.colors.length - 1);
    selectedNodeIndex = index;
    loadUI();
}

function loadUI() {
    const space = getActiveSpace();
    const config = space.themeConfig;
    const currentTheme = config.theme || "custom";

    // 1. Sync Preset Selection Circles
    presetCircles.forEach(circle => {
        circle.classList.toggle("active", circle.dataset.preset === currentTheme);
    });

    // 2. Custom Circle preview dynamically shows custom colors
    const customPreview = document.querySelector(".preview-custom");
    if (customPreview && config.customColors) {
        if (config.customColors.length === 1) {
            customPreview.style.background = config.customColors[0];
        } else if (config.customColors.length === 2) {
            customPreview.style.background = `linear-gradient(135deg, ${config.customColors[0]}, ${config.customColors[1]})`;
        } else {
            customPreview.style.background = `linear-gradient(135deg, ${config.customColors[0]}, ${config.customColors[1]}, ${config.customColors[2]})`;
        }
    }

    // 3. Colour board: a live preview with the dots where their colours show
    if (selectedNodeIndex >= config.colors.length) {
        selectedNodeIndex = Math.max(0, config.colors.length - 1);
    }

    colorNodes.forEach((node, i) => {
        const shown = i < config.colors.length;
        node.style.display = shown ? "block" : "none";
        nodeCaptions[i].hidden = !shown;
        if (!shown) return;
        const colorVal = config.colors[i] || "#101a14";
        node.style.backgroundColor = colorVal;
        if (colorPickers[i]) colorPickers[i].value = colorVal;
    });
    renderBoard(config);
    renderArrangements(config);
    if (typeof syncSheet === "function" && sheetIndex !== null) syncSheet();

    if (config.colors.length === 0) {
        selectionRing.classList.add("hidden");
    }

    // 4. Update Font Selection
    fontOptions.forEach(opt => {
        opt.classList.toggle("active", opt.dataset.font === (config.font || "default"));
    });

    if (addBtn) addBtn.disabled = config.colors.length >= 3;
    if (removeBtn) removeBtn.disabled = config.colors.length <= 1;

    syncSwatchSelection();
    syncMediaUI(space);
}

// =========================================================
// IMAGE / VIDEO THEME (this space's sidebar only)
// =========================================================
let mountedCircleKey = null;
let mountedPreviewKey = null;
let circleMount = null;
let previewMount = null;

function mediaKey(media) {
    return media ? media.id + "|" + JSON.stringify(media.crop || {}) : null;
}

function showMediaStatus(text, isError = false) {
    mediaStatus.textContent = text || "";
    mediaStatus.hidden = !text;
    mediaStatus.classList.toggle("is-error", Boolean(isError));
}

async function syncMediaUI(space) {
    const media = space.themeConfig.media || null;
    const matching = isNtpMatching();
    const active = Boolean(media && media.enabled) && !matching;

    presetCircles.forEach(circle => {
        if (active) circle.classList.remove("active");
    });
    mediaCircle.classList.toggle("active", active);
    mediaCircle.title = media ? (active ? "Image or video theme (on)" : "Use your image or video") : "Add an image or video";
    canvasArea.hidden = active;
    if (swatchesRow) swatchesRow.hidden = active;
    if (active) closeColorSheet();
    renderArrangements(space.themeConfig);
    mediaCard.hidden = !active;
    if (media) mediaKindLabel.textContent = media.kind === "video" ? "Video" : "Image";

    // Small thumbnail in the circle
    const circleKey = mediaKey(media);
    if (circleKey !== mountedCircleKey) {
        mountedCircleKey = circleKey;
        if (circleMount) circleMount.destroy();
        circleMount = null;
        mediaCirclePreview.classList.toggle("has-media", Boolean(media));
        if (media) {
            circleMount = await AxisMedia.mount(mediaCirclePreview, media, { autoplay: false }).catch(() => null);
            if (!circleMount) mediaCirclePreview.classList.remove("has-media");
        }
    }

    // Big preview in the card
    const previewKey = active ? circleKey : null;
    if (previewKey !== mountedPreviewKey) {
        mountedPreviewKey = previewKey;
        if (previewMount) previewMount.destroy();
        previewMount = null;
        if (active) previewMount = await AxisMedia.mount(mediaPreviewBox, media).catch(() => null);
    }
}

function openCropper(mediaId, fresh) {
    const space = getActiveSpace();
    // New tab: the space whose new tab theme this is (blank = the shared one)
    const forSpace = IS_NTP ? (AxisNtpTheme.read().scope || "") : space.id;
    const message = { type: "OPEN_MEDIA_CROPPER", mediaId, spaceId: forSpace, target: EDIT_TARGET, fresh };
    if (window.parent && window.parent !== window) {
        // In the sidebar's theme drawer (or Manage Spaces): the page shows it as an overlay
        window.parent.postMessage(message, "*");
    } else {
        // Opened as its own window (e.g. from Chrome's side panel)
        const query = new URLSearchParams({
            media: mediaId,
            target: EDIT_TARGET,
            space: String(forSpace),
            aspect: String(IS_NTP ? screen.width / screen.height : AxisMedia.SIDEBAR_ASPECT),
            fresh: fresh ? "1" : "0"
        });
        window.axisOpenWindow({
            url: chrome.runtime.getURL("media-cropper.html") + "?" + query.toString(),
            type: "popup",
            width: 1100,
            height: 760
        });
    }
}

mediaCircle.addEventListener("click", () => {
    const media = getActiveSpace().themeConfig.media;
    if (media && (!media.enabled || isNtpMatching())) {
        updateActiveTheme(c => { if (c.media) c.media.enabled = true; });
    } else if (!media) {
        mediaFileInput.click();
    }
});

mediaFileInput.addEventListener("change", async () => {
    const file = mediaFileInput.files && mediaFileInput.files[0];
    mediaFileInput.value = "";
    if (!file) return;

    showMediaStatus("Loading " + (file.type.startsWith("video/") ? "video" : "image") + "...");
    mediaCirclePreview.classList.add("is-loading");
    try {
        const saved = await AxisMedia.saveFile(file);
        showMediaStatus("");
        openCropper(saved.id, true);
    } catch (e) {
        showMediaStatus(e.message || "Couldn't add that file.", true);
    } finally {
        mediaCirclePreview.classList.remove("is-loading");
    }
});

document.getElementById("media-adjust").addEventListener("click", () => {
    const media = getActiveSpace().themeConfig.media;
    if (media) openCropper(media.id, false);
});

document.getElementById("media-replace").addEventListener("click", () => mediaFileInput.click());

document.getElementById("media-remove").addEventListener("click", async () => {
    const media = getActiveSpace().themeConfig.media;
    if (!media) return;
    updateActiveTheme(c => { delete c.media; });
    if (!AxisMedia.referencedIds().has(media.id)) {
        await AxisMedia.remove(media.id).catch(() => { });
    }
});

// Tidy up files nothing uses any more (e.g. from deleted spaces)
AxisMedia.cleanupUnused();

// Preset circles click handling
presetCircles.forEach(circle => {
    circle.addEventListener("click", () => {
        const selectedPreset = circle.dataset.preset;
        updateActiveTheme(c => {
            turnOffMedia(c);
            c.theme = selectedPreset;
            if (selectedPreset === "custom") {
                c.colors = [...(c.customColors || ["#101a14", "#1f8a55"])];
            } else if (presetColorMap[selectedPreset]) {
                c.colors = [...presetColorMap[selectedPreset]];
            }
            selectedNodeIndex = 0;
        });
    });
});

let suppressNodeClick = false;

colorNodes.forEach((node, i) => {
    node.addEventListener("click", () => {
        if (suppressNodeClick) {
            suppressNodeClick = false;
            return;
        }
        if (selectedNodeIndex === i) {
            // Second click on the selected dot: open (or close) the colour palette
            if (sheetIndex === i) closeColorSheet();
            else openColorSheet(i);
        } else {
            selectNode(i);
            // Palette already open: it switches to this dot
            if (sheetIndex !== null) openColorSheet(i);
        }
    });
});

// =========================================================
// COLOUR BOARD (live preview + draggable glows)
// ---------------------------------------------------------
// Colour 1 fills the background (dashed dot, bottom-left). Colours 2 and 3
// are glows: their dots sit where they glow from, and dragging one moves the
// glow on the sidebar / new tab too (saved as themeConfig.lights, in %).
// =========================================================
const BASE_SPOT = { left: "44px", top: "calc(100% - 46px)" };
let dragLights = null; // the positions while a glow is being dragged

function boardColors(config) {
    const colors = Array.isArray(config.colors) && config.colors.length ? config.colors : ["#101a14"];
    return [colors[0], colors[1] || colors[0], colors[2]];
}

function paintSurface(el, colors, lights) {
    const list = colors.filter(Boolean);
    el.style.backgroundColor = list[0];
    el.style.backgroundImage = list.length > 1 ? AxisLights.gradient([list[0], list[1], list[2]], lights) : "none";
}

// Keep the dots fully on the board
const onBoard = (v) => Math.min(96, Math.max(4, v));

function placeNode(i, left, top, nearBottom) {
    const node = colorNodes[i];
    node.style.left = left;
    node.style.top = top;
    const caption = nodeCaptions[i];
    caption.style.left = left;
    // Caption under the dot, or above it near the bottom edge
    caption.style.top = nearBottom ? `calc(${top} - 34px)` : `calc(${top} + 19px)`;
    if (i === selectedNodeIndex) {
        selectionRing.style.left = left;
        selectionRing.style.top = top;
    }
}

function renderBoard(config, lights = dragLights || AxisLights.read(config)) {
    const count = Math.min(3, config.colors.length);
    paintSurface(boardPaint, boardColors(config).slice(0, Math.max(1, count)), lights);
    placeNode(0, BASE_SPOT.left, BASE_SPOT.top, true);
    for (let i = 1; i < 3; i++) {
        const l = lights[i - 1];
        // A dot never hangs off the edge, however small the board gets
        const at = (v) => `clamp(18px, ${onBoard(v)}%, calc(100% - 18px))`;
        placeNode(i, at(l.x), at(l.y), l.y > 84);
    }
    selectionRing.classList.toggle("hidden", count === 0);
}

// Save the glow positions (while dragging: a few times a second, so the
// sidebar follows along; once more when you let go)
let lightsSaveTimer = null;
let lightsSavedAt = 0;

function saveLights(lights, now = false) {
    clearTimeout(lightsSaveTimer);
    const write = () => {
        lightsSavedAt = Date.now();
        updateActiveTheme(c => {
            // Moving a glow on a preset starts a custom theme from its colours
            if (c.theme !== "custom" || !Array.isArray(c.customColors) || !c.customColors.length) {
                c.customColors = [...(c.colors && c.colors.length ? c.colors : ["#101a14", "#1f8a55"])];
                c.colors = [...c.customColors];
            }
            c.theme = "custom";
            c.lights = lights.map(l => ({
                x: AxisLights.clamp(l.x, 50),
                y: AxisLights.clamp(l.y, 50),
                r: AxisLights.clampRadius(l.r)
            }));
        });
    };
    if (now) write();
    else lightsSaveTimer = setTimeout(write, Math.max(0, 110 - (Date.now() - lightsSavedAt)));
}

[1, 2].forEach(i => {
    const node = colorNodes[i];
    node.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const config = getActiveSpace().themeConfig;
        const start = { x: e.clientX, y: e.clientY };
        let moved = false;
        node.setPointerCapture(e.pointerId);

        const move = (ev) => {
            if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
            if (!moved) {
                moved = true;
                dragLights = AxisLights.read(config);
                if (selectedNodeIndex !== i) {
                    selectedNodeIndex = i;
                    syncSwatchSelection();
                }
                node.classList.add("dragging");
                canvasArea.classList.add("dragging");
            }
            const box = canvasArea.getBoundingClientRect();
            dragLights[i - 1] = {
                ...dragLights[i - 1],
                x: AxisLights.clamp(onBoard((ev.clientX - box.left) / box.width * 100), 50),
                y: AxisLights.clamp(onBoard((ev.clientY - box.top) / box.height * 100), 50)
            };
            renderBoard(config, dragLights);
            renderArrangements(config, dragLights);
            saveLights(dragLights);
        };
        const end = () => {
            node.removeEventListener("pointermove", move);
            node.removeEventListener("pointerup", end);
            node.removeEventListener("pointercancel", end);
            if (!moved) return;
            suppressNodeClick = true;
            setTimeout(() => { suppressNodeClick = false; }, 0);
            node.classList.remove("dragging");
            canvasArea.classList.remove("dragging");
            const finalLights = dragLights;
            dragLights = null;
            saveLights(finalLights, true);
        };
        node.addEventListener("pointermove", move);
        node.addEventListener("pointerup", end);
        node.addEventListener("pointercancel", end);
    });

    // Arrow keys nudge the selected glow
    node.tabIndex = 0;
    node.addEventListener("keydown", (e) => {
        const step = e.shiftKey ? 10 : 2;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (!delta) {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                node.click();
            }
            return;
        }
        e.preventDefault();
        const lights = AxisLights.read(getActiveSpace().themeConfig);
        const l = lights[i - 1];
        lights[i - 1] = { ...l, x: onBoard(l.x + delta[0]), y: onBoard(l.y + delta[1]) };
        selectedNodeIndex = i;
        saveLights(lights, true);
    });
});
colorNodes[0].tabIndex = 0;
colorNodes[0].addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        colorNodes[0].click();
    }
});

// =========================================================
// "SAME COLOURS, DIFFERENT PLACES"
// Each colour as the background, the others glowing from the same spots.
// Listed in a fixed order, so clicking one just moves the highlight.
// =========================================================
function arrangementsOf(colors) {
    const n = colors.length;
    const turns = colors.map((_, k) => colors.map((__, j) => colors[(j + k) % n]));
    // Start the list from the same arrangement whichever one is in use
    const key = (list) => list.join(",").toLowerCase();
    const first = turns.reduce((best, t, k) => key(t) < key(turns[best]) ? k : best, 0);
    return turns.map((_, k) => turns[(first + k) % n]);
}

function renderArrangements(config, lights = dragLights || AxisLights.read(config)) {
    const colors = (config.colors || []).slice(0, 3);
    arrangements.hidden = colors.length < 2 || canvasArea.hidden;
    if (arrangements.hidden) return;
    const list = arrangementsOf(colors);
    while (arrangementsRow.children.length > list.length) arrangementsRow.lastChild.remove();
    while (arrangementsRow.children.length < list.length) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "arrangement";
        button.addEventListener("click", () => useArrangement(button.axisColors));
        arrangementsRow.appendChild(button);
    }
    const current = colors.join(",").toLowerCase();
    list.forEach((option, k) => {
        const button = arrangementsRow.children[k];
        button.axisColors = option;
        paintSurface(button, [option[0], option[1], option[2]], lights);
        const isCurrent = option.join(",").toLowerCase() === current;
        button.classList.toggle("current", isCurrent);
        button.setAttribute("aria-pressed", String(isCurrent));
        button.title = isCurrent ? "Your theme" : `Use ${option[0]} as the background`;
        button.setAttribute("aria-label", (isCurrent ? "Current: " : "Use ") + option[0] + " as the background");
    });
}

function useArrangement(option) {
    if (!Array.isArray(option)) return;
    const config = getActiveSpace().themeConfig;
    if (option.join(",").toLowerCase() === (config.colors || []).slice(0, 3).join(",").toLowerCase()) return;
    // Keep the same colour selected after it moves
    const selectedColor = config.colors[selectedNodeIndex];
    updateActiveTheme(c => {
        turnOffMedia(c);
        c.theme = "custom";
        c.customColors = [...option];
        c.colors = [...option];
        const at = option.indexOf(selectedColor);
        if (at >= 0) selectedNodeIndex = at;
    });
}

// Sets one dot's colour (a preset becomes a custom theme with its colours)
function applyNodeColor(i, hex) {
    updateActiveTheme(c => {
        turnOffMedia(c);
        if (c.theme !== "custom") {
            c.customColors = [...c.colors];
        } else if (!c.customColors) {
            c.customColors = [...c.colors];
        }
        c.theme = "custom";
        c.customColors[i] = hex;
        c.colors[i] = hex;
    });
}

colorPickers.forEach((picker, i) => {
    picker.addEventListener("input", (e) => applyNodeColor(i, e.target.value));
});

// =========================================================
// COLOUR PALETTE
// ---------------------------------------------------------
// Click the selected dot again: pick any colour (saturation/brightness
// square, hue slider, hex code, screen eyedropper). Glows also get a radius.
// Changes save a few times a second while dragging, so the sidebar or new tab
// follows along.
// =========================================================
const sheet = document.getElementById("color-sheet");
const sheetSwatch = document.getElementById("sheet-swatch");
const sheetTitle = document.getElementById("sheet-title");
const sheetDone = document.getElementById("sheet-done");
const svArea = document.getElementById("sv-area");
const svHandle = document.getElementById("sv-handle");
const hueSlider = document.getElementById("hue-slider");
const hexInput = document.getElementById("hex-input");
const hexField = hexInput.closest(".hex-field");
const eyedropperBtn = document.getElementById("eyedropper-btn");
const radiusRow = document.getElementById("radius-row");
const radiusSlider = document.getElementById("radius-slider");
const radiusValue = document.getElementById("radius-value");

let sheetHsv = { h: 0, s: 0, v: 0 };
let sheetHex = "#000000";
let sheetRadiusBusy = false;

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeHex(value) {
    const m = String(value || "").trim().match(HEX_RE);
    if (!m) return null;
    let h = m[1].toLowerCase();
    if (h.length === 3) h = h.split("").map(ch => ch + ch).join("");
    return "#" + h;
}

function hexToHsv(hex) {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    return { h, s: max ? d / max : 0, v: max };
}

function hsvToHex({ h, s, v }) {
    const f = (k) => {
        const kk = (k + h / 60) % 6;
        return v - v * s * Math.max(0, Math.min(kk, 4 - kk, 1));
    };
    return "#" + [f(5), f(3), f(1)].map(x => Math.round(x * 255).toString(16).padStart(2, "0")).join("");
}

// A typed or picked colour, keeping the current hue (and saturation for
// black) when the colour itself has none, so the sliders don't jump
function hsvKeepingHue(hex) {
    const next = hexToHsv(hex);
    if (next.s === 0 || next.v === 0) next.h = sheetHsv.h;
    if (next.v === 0) next.s = sheetHsv.s;
    return next;
}

function sheetConfig() {
    return getActiveSpace().themeConfig;
}

// Draws the palette from sheetHsv (and the hex box unless you're typing in it)
function paintSheet({ keepHexText = false } = {}) {
    const { h, s, v } = sheetHsv;
    svArea.style.background = hsvToHex({ h, s: 1, v: 1 });
    svHandle.style.left = (s * 100) + "%";
    svHandle.style.top = ((1 - v) * 100) + "%";
    svHandle.style.background = sheetHex;
    svArea.setAttribute("aria-valuetext", `Saturation ${Math.round(s * 100)}%, brightness ${Math.round(v * 100)}%`);
    hueSlider.value = String(Math.round(h));
    sheetSwatch.style.background = sheetHex;
    if (!keepHexText) {
        hexInput.value = sheetHex.slice(1).toUpperCase();
        hexField.classList.remove("invalid");
    }
}

// Pulls the dot's current colour and radius into the palette
function syncSheet() {
    if (sheetIndex === null) return;
    const config = sheetConfig();
    if (!config || sheetIndex >= (config.colors || []).length || canvasArea.hidden) {
        closeColorSheet();
        return;
    }
    const hex = normalizeHex(config.colors[sheetIndex]) || "#000000";
    // Keep the hue you chose when the colour itself has none (greys, black)
    if (hex !== sheetHex || hsvToHex(sheetHsv) !== hex) {
        sheetHsv = hsvKeepingHue(hex);
        sheetHex = hex;
    }
    const isBase = sheetIndex === 0;
    sheetTitle.textContent = isBase ? "Background colour" : "Glow colour";
    sheetSwatch.classList.toggle("is-base", isBase);
    radiusRow.hidden = isBase;
    if (!isBase && !sheetRadiusBusy) {
        const r = AxisLights.read(config)[sheetIndex - 1].r;
        radiusSlider.value = String(Math.round(r * 100));
        radiusValue.textContent = Math.round(r * 100) + "%";
    }
    paintSheet({ keepHexText: document.activeElement === hexInput });
}

function openColorSheet(i) {
    flushSheetColor();
    sheetIndex = i;
    sheetHex = "";
    sheet.hidden = false;
    document.body.classList.add("sheet-open");
    syncSheet();
}

function closeColorSheet() {
    if (sheetIndex === null && sheet.hidden) return;
    flushSheetColor();
    sheetIndex = null;
    sheet.hidden = true;
    document.body.classList.remove("sheet-open");
}

// Saving: at most every 80 ms while dragging, and right away when you let go
let sheetSaveTimer = null;
let sheetSavedAt = 0;
let sheetPending = null;

function flushSheetColor() {
    clearTimeout(sheetSaveTimer);
    const pending = sheetPending;
    sheetPending = null;
    if (!pending) return;
    sheetSavedAt = Date.now();
    applyNodeColor(pending.i, pending.hex);
}

function setSheetColor(hsv, { now = false, keepHexText = false } = {}) {
    if (sheetIndex === null) return;
    sheetHsv = hsv;
    sheetHex = hsvToHex(hsv);
    paintSheet({ keepHexText });
    // Show it on the dot and board straight away
    colorNodes[sheetIndex].style.backgroundColor = sheetHex;
    sheetPending = { i: sheetIndex, hex: sheetHex };
    clearTimeout(sheetSaveTimer);
    if (now) flushSheetColor();
    else sheetSaveTimer = setTimeout(flushSheetColor, Math.max(0, 80 - (Date.now() - sheetSavedAt)));
}

// Saturation / brightness square
function svFromPointer(ev) {
    const box = svArea.getBoundingClientRect();
    const s = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width));
    const v = 1 - Math.min(1, Math.max(0, (ev.clientY - box.top) / box.height));
    return { h: sheetHsv.h, s, v };
}

svArea.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    svArea.focus();
    svArea.setPointerCapture(e.pointerId);
    setSheetColor(svFromPointer(e));
    const move = (ev) => setSheetColor(svFromPointer(ev));
    const end = () => {
        svArea.removeEventListener("pointermove", move);
        svArea.removeEventListener("pointerup", end);
        svArea.removeEventListener("pointercancel", end);
        flushSheetColor();
    };
    svArea.addEventListener("pointermove", move);
    svArea.addEventListener("pointerup", end);
    svArea.addEventListener("pointercancel", end);
});

svArea.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d) return;
    e.preventDefault();
    setSheetColor({
        h: sheetHsv.h,
        s: Math.min(1, Math.max(0, sheetHsv.s + d[0])),
        v: Math.min(1, Math.max(0, sheetHsv.v + d[1]))
    }, { now: true });
});

// Hue
hueSlider.addEventListener("input", () => {
    setSheetColor({ ...sheetHsv, h: Number(hueSlider.value) % 360 });
});
hueSlider.addEventListener("change", flushSheetColor);

// Hex code: applied as soon as it's a full colour
hexInput.addEventListener("input", () => {
    const hex = normalizeHex(hexInput.value);
    const full = /^#?[0-9a-f]{6}$/i.test(hexInput.value.trim());
    hexField.classList.toggle("invalid", !hex && hexInput.value.trim() !== "");
    if (hex && full) setSheetColor(hsvKeepingHue(hex), { keepHexText: true });
});
hexInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
        e.preventDefault();
        hexInput.blur();
    }
});
hexInput.addEventListener("blur", () => {
    const hex = normalizeHex(hexInput.value);
    if (hex && hex !== sheetHex) setSheetColor(hsvKeepingHue(hex), { now: true });
    else flushSheetColor();
    paintSheet();
});

// Pick a colour from anywhere on screen (where the browser offers it)
if ("EyeDropper" in window) {
    eyedropperBtn.hidden = false;
    eyedropperBtn.addEventListener("click", async () => {
        try {
            const result = await new window.EyeDropper().open();
            const hex = normalizeHex(result && result.sRGBHex);
            if (hex && sheetIndex !== null) setSheetColor(hsvKeepingHue(hex), { now: true });
        } catch { /* closed without picking */ }
    });
}

// Glow radius (not for the background colour)
radiusSlider.addEventListener("input", () => {
    if (sheetIndex === null || sheetIndex === 0) return;
    sheetRadiusBusy = true;
    const r = AxisLights.clampRadius(Number(radiusSlider.value) / 100);
    radiusValue.textContent = Math.round(r * 100) + "%";
    const lights = AxisLights.read(sheetConfig());
    lights[sheetIndex - 1] = { ...lights[sheetIndex - 1], r };
    renderBoard(sheetConfig(), lights);
    renderArrangements(sheetConfig(), lights);
    saveLights(lights);
});
radiusSlider.addEventListener("change", () => {
    if (sheetIndex === null || sheetIndex === 0) return;
    const r = AxisLights.clampRadius(Number(radiusSlider.value) / 100);
    const lights = AxisLights.read(sheetConfig());
    lights[sheetIndex - 1] = { ...lights[sheetIndex - 1], r };
    saveLights(lights, true);
    sheetRadiusBusy = false;
});

sheetDone.addEventListener("click", closeColorSheet);

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !sheet.hidden) {
        e.preventDefault();
        e.stopPropagation();
        closeColorSheet();
    }
}, true);

// Clicking elsewhere closes it (dots, swatches and the palette itself don't)
document.addEventListener("pointerdown", (e) => {
    if (sheet.hidden) return;
    if (sheet.contains(e.target) || e.target.closest(".color-node, .presets-row, .arrangements")) return;
    closeColorSheet();
}, true);

function getRandomColor() {
    const rc = () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0');
    return `#${rc()}${rc()}${rc()}`;
}

if (addBtn) {
    addBtn.onclick = () => updateActiveTheme(c => {
        if (c.theme !== "custom") {
            c.customColors = [...c.colors];
        } else if (!c.customColors) {
            c.customColors = [...c.colors];
        }
        c.theme = "custom";

        if (c.customColors.length < 3) {
            c.customColors.push(getRandomColor());
            c.colors = [...c.customColors];
            selectedNodeIndex = c.colors.length - 1;
        }
    });
}

if (removeBtn) {
    removeBtn.onclick = () => updateActiveTheme(c => {
        if (c.theme !== "custom") {
            c.customColors = [...c.colors];
        } else if (!c.customColors) {
            c.customColors = [...c.colors];
        }
        c.theme = "custom";

        if (c.customColors.length > 1) {
            // The glows left keep their spots (a colour that becomes the
            // background has no spot; the freed spot is kept for the next colour added)
            const spots = AxisLights.read(c);
            const removed = selectedNodeIndex;
            const owners = c.customColors.map((_, k) => k).filter(k => k !== removed);
            const newSpots = owners.slice(1).map(k => spots[k - 1] || null).filter(Boolean);
            spots.forEach(sp => { if (newSpots.length < 2 && !newSpots.includes(sp)) newSpots.push(sp); });
            if (AxisLights.has(c) || removed !== c.customColors.length - 1) c.lights = newSpots.slice(0, 2);

            c.customColors.splice(selectedNodeIndex, 1);
            c.colors = [...c.customColors];
            selectedNodeIndex = Math.max(0, selectedNodeIndex - 1);
        }
    });
}

fontBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    fontDropdown?.classList.toggle("hidden");
});

document.addEventListener("click", (e) => {
    if (!e.target.closest(".font-selector")) fontDropdown?.classList.add("hidden");
});

window.addEventListener("blur", () => {
    fontDropdown?.classList.add("hidden");
});

fontOptions.forEach(opt => {
    opt.addEventListener("click", () => {
        updateActiveTheme(c => c.font = opt.dataset.font);
        fontDropdown?.classList.add("hidden");
    });
});

// =========================================================
// ARC THEME PALETTES (5 PAGES)
// =========================================================
const ARC_THEME_PALETTES = [
  // Page 1: Vibrant Solids
  [
    { type: "solid", color: "#f1eae5" },
    { type: "solid", color: "#e69fba" },
    { type: "solid", color: "#9e749b" },
    { type: "solid", color: "#e1686f" },
    { type: "solid", color: "#ef8c62" },
    { type: "solid", color: "#f2d66d" },
    { type: "solid", color: "#73e59c" },
    { type: "solid", color: "#7fb8d6" },
    { type: "solid", color: "#666786" }
  ],
  // Page 2: Duotone Gradients
  [
    { type: "gradient", colors: ["#d0cfc7", "#d1cdc7"] },
    { type: "gradient", colors: ["#c79892", "#c697a3"] },
    { type: "gradient", colors: ["#8b6777", "#84677a"] },
    { type: "gradient", colors: ["#c38a5f", "#c3877d"] },
    { type: "gradient", colors: ["#d0b558", "#d3a36e"] },
    { type: "gradient", colors: ["#afcc61", "#b9b062"] },
    { type: "gradient", colors: ["#65c4b5", "#71c6a5"] },
    { type: "gradient", colors: ["#717eba", "#718db2"] },
    { type: "gradient", colors: ["#685b77", "#676276"] }
  ],
  // Page 3: Pastel Tones
  [
    { type: "solid", color: "#fefbfa" },
    { type: "solid", color: "#fbeaf3" },
    { type: "solid", color: "#ecd2ea" },
    { type: "solid", color: "#f7cdd2" },
    { type: "solid", color: "#fae1d5" },
    { type: "solid", color: "#fef9e7" },
    { type: "solid", color: "#e4fcec" },
    { type: "solid", color: "#e0f2fb" },
    { type: "solid", color: "#c5c6e2" }
  ],
  // Page 4: Muted / Deep Earthy Tones
  [
    { type: "solid", color: "#4b3b58" },
    { type: "solid", color: "#623856" },
    { type: "solid", color: "#854444" },
    { type: "solid", color: "#a77048" },
    { type: "solid", color: "#d1b46a" },
    { type: "solid", color: "#cdcca8" },
    { type: "solid", color: "#84a885" },
    { type: "solid", color: "#34604b" },
    { type: "solid", color: "#2d4468" }
  ],
  // Page 5: Monochrome / Grayscale
  [
    { type: "solid", color: "#ffffff" },
    { type: "solid", color: "#e5e5e5" },
    { type: "solid", color: "#cccccc" },
    { type: "solid", color: "#b3b3b3" },
    { type: "solid", color: "#808080" },
    { type: "solid", color: "#666666" },
    { type: "solid", color: "#333333" },
    { type: "solid", color: "#191919" },
    { type: "solid", color: "#000000" }
  ]
];

let currentPalettePage = 0;

function renderBottomPaletteSelector() {
  const container = document.getElementById("swatch-container");
  if (!container) return;

  container.innerHTML = "";
  const pageSwatches = ARC_THEME_PALETTES[currentPalettePage];

  pageSwatches.forEach((swatch) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "swatch-dot";

    if (swatch.type === "gradient") {
      dot.style.background = `linear-gradient(135deg, ${swatch.colors[0]}, ${swatch.colors[1]})`;
      dot.dataset.color = swatch.colors[0].toLowerCase();
    } else {
      dot.style.backgroundColor = swatch.color;
      dot.dataset.color = swatch.color.toLowerCase();
    }

    dot.addEventListener("click", () => {
      commitCustomTheme(swatch);
    });

    container.appendChild(dot);
  });

  syncSwatchSelection();
}

// A swatch recolours ONLY the selected dot (like Arc). It used to replace every
// colour with [swatch, swatch], which made all dots the same colour and threw
// away a preset's other colours.
function commitCustomTheme(swatch) {
  const newColor = swatch.type === "gradient" ? swatch.colors[0] : swatch.color;

  updateActiveTheme(c => {
    turnOffMedia(c);
    // Coming from a preset: start the custom theme from the preset's colours
    // (the ones shown on the dots), so the other colours carry over.
    if (c.theme !== "custom" || !Array.isArray(c.customColors) || c.customColors.length === 0) {
      c.customColors = [...(c.colors && c.colors.length ? c.colors : ["#101a14", "#1f8a55"])];
    }
    c.theme = "custom";

    const index = Math.min(selectedNodeIndex, c.customColors.length - 1);
    c.customColors[index] = newColor;
    c.colors = [...c.customColors];
  });
}

// Highlight the swatch that matches the selected dot's colour (if any)
function syncSwatchSelection() {
  const config = getActiveSpace().themeConfig;
  const current = String(config.colors[selectedNodeIndex] || "").toLowerCase();
  document.querySelectorAll(".swatch-dot").forEach(dot => {
    dot.classList.toggle("selected", dot.dataset.color === current);
  });
}

document.getElementById("palette-prev-btn")?.addEventListener("click", () => {
  currentPalettePage = (currentPalettePage - 1 + ARC_THEME_PALETTES.length) % ARC_THEME_PALETTES.length;
  renderBottomPaletteSelector();
});

document.getElementById("palette-next-btn")?.addEventListener("click", () => {
  currentPalettePage = (currentPalettePage + 1) % ARC_THEME_PALETTES.length;
  renderBottomPaletteSelector();
});

window.addEventListener("storage", loadUI);

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    renderBottomPaletteSelector();
    loadUI();
  });
} else {
  renderBottomPaletteSelector();
  loadUI();
}