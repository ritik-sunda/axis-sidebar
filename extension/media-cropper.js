// =========================================================
// AREA SELECTION WINDOW for image/video themes
// ---------------------------------------------------------
// URL params:
//   media  = id of the uploaded file in AxisMedia (IndexedDB)
//   target = "sidebar"   -> a space's sidebar
//            "ntp"       -> the new tab page's own image/video
//            "ntp-match" -> the new tab's area of the SIDEBAR's image/video ("Match sidebar")
//   space  = space id (sidebar target)
//   aspect = width / height of the area being filled
//   fresh  = "1" when this is a brand-new upload (deleted again on Cancel)
// Opened as an overlay iframe by content.js, or as its own popup window.
// =========================================================

const params = new URLSearchParams(location.search);
const mediaId = params.get("media");
const target = ["ntp", "ntp-match"].includes(params.get("target")) ? params.get("target") : "sidebar";
const forNewTab = target !== "sidebar";
const spaceId = params.get("space");
// New tab targets: which space's new tab theme this is for, when each space has
// its own ("Different for each space"); otherwise the shared new tab theme
const readNtp = () => AxisNtpTheme.read(spaceId || undefined);
const isFresh = params.get("fresh") === "1";
const inWindow = window.parent === window;

let aspect = parseFloat(params.get("aspect"));
if (!(aspect > 0.1 && aspect < 10)) {
    aspect = forNewTab ? screen.width / screen.height : AxisMedia.SIDEBAR_ASPECT;
}

const stageWrap = document.getElementById("stage-wrap");
const stage = document.getElementById("stage");
const stageMedia = document.getElementById("stage-media");
const frame = document.getElementById("crop-frame");
const previewBox = document.getElementById("preview-box");
const previewCanvas = document.getElementById("preview-canvas");
const previewMock = document.getElementById("preview-mock");
const errorEl = document.getElementById("cropper-error");
const saveBtn = document.getElementById("save-btn");
const cancelBtn = document.getElementById("cancel-btn");

let meta = null;      // { kind, width, height }
let mediaEl = null;   // <img> or <video>
let crop = null;      // { x, y, w, h } as fractions of the media
let stageW = 0;
let stageH = 0;
let drag = null;
let closed = false;

if (inWindow) document.documentElement.classList.add("is-window");
document.getElementById("cropper-title").textContent = forNewTab
    ? "Choose what shows on your new tab"
    : "Choose what shows in your sidebar";

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
}

// ---------------------------------------------------------
// Crop helpers (everything is kept at the target's exact shape)
// ---------------------------------------------------------
function fitCrop(c) {
    let w = c.w;
    let h = (w * meta.width) / (aspect * meta.height);
    if (h > 1) {
        h = 1;
        w = (aspect * meta.height) / meta.width;
    }
    if (w > 1) {
        w = 1;
        h = meta.width / (aspect * meta.height);
    }
    const cx = c.x + c.w / 2;
    const cy = c.y + c.h / 2;
    return {
        x: clamp(cx - w / 2, 0, 1 - w),
        y: clamp(cy - h / 2, 0, 1 - h),
        w,
        h
    };
}

function existingCropForThisMedia() {
    try {
        if (target === "sidebar") {
            const spaces = JSON.parse(localStorage.getItem("spaces")) || [];
            const media = spaces.find(s => String(s.id) === String(spaceId))?.themeConfig?.media;
            if (media && media.id === mediaId && media.crop) return media.crop;
        } else if (target === "ntp") {
            const own = readNtp().own;
            if (own.media && own.media.id === mediaId && own.media.crop) return own.media.crop;
        } else {
            const saved = readNtp().matchCrops[mediaId];
            if (saved && saved.crop) return saved.crop;
        }
    } catch { }
    return null;
}

// ---------------------------------------------------------
// Layout
// ---------------------------------------------------------
function layoutStage() {
    const wrap = stageWrap.getBoundingClientRect();
    const scale = Math.min(wrap.width / meta.width, wrap.height / meta.height);
    stageW = Math.max(1, Math.floor(meta.width * scale));
    stageH = Math.max(1, Math.floor(meta.height * scale));
    stage.style.width = stageW + "px";
    stage.style.height = stageH + "px";
    layoutPreview();
    renderFrame();
}

function layoutPreview() {
    const maxH = Math.max(160, stageWrap.getBoundingClientRect().height);
    let w = forNewTab ? 300 : 150;
    let h = w / aspect;
    if (h > maxH) {
        h = maxH;
        w = h * aspect;
    }
    const dpr = window.devicePixelRatio || 1;
    previewCanvas.width = Math.round(w * dpr);
    previewCanvas.height = Math.round(h * dpr);
    previewCanvas.style.width = Math.round(w) + "px";
    previewCanvas.style.height = Math.round(h) + "px";
    previewBox.style.borderRadius = forNewTab ? "10px" : "16px";
}

function renderFrame() {
    frame.style.left = crop.x * stageW + "px";
    frame.style.top = crop.y * stageH + "px";
    frame.style.width = crop.w * stageW + "px";
    frame.style.height = crop.h * stageH + "px";
    drawPreview();
    updateMockContrast();
}

// ---------------------------------------------------------
// Live preview
// ---------------------------------------------------------
function buildMock() {
    previewMock.replaceChildren();
    const wrap = document.createElement("div");
    if (forNewTab) {
        wrap.className = "mock-ntp";
        const clock = document.createElement("div");
        clock.className = "mock-clock";
        clock.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        const search = document.createElement("div");
        search.className = "mock-search";
        wrap.append(clock, search);
    } else {
        wrap.className = "mock-sidebar";
        const title = document.createElement("div");
        title.className = "mock-title";
        wrap.appendChild(title);
        ["", "", "faint", "gap", "", "", "", "faint"].forEach(kind => {
            const el = document.createElement("div");
            el.className = kind === "gap" ? "mock-gap" : "mock-row " + kind;
            wrap.appendChild(el);
        });
    }
    previewMock.appendChild(wrap);
}

function drawPreview() {
    if (!mediaEl || !meta) return;
    if (meta.kind === "video" && mediaEl.readyState < 2) return;
    const ctx = previewCanvas.getContext("2d");
    try {
        ctx.drawImage(mediaEl,
            crop.x * meta.width, crop.y * meta.height, crop.w * meta.width, crop.h * meta.height,
            0, 0, previewCanvas.width, previewCanvas.height);
    } catch { }
}

let contrastTimer = null;
let lastLuminance = 0.3;
function updateMockContrast() {
    clearTimeout(contrastTimer);
    contrastTimer = setTimeout(() => {
        if (meta.kind === "video" && mediaEl.readyState < 2) return;
        lastLuminance = AxisMedia.sampleLuminance(mediaEl, meta.width, meta.height, crop);
        const light = lastLuminance > 0.6;
        const mock = previewMock.firstElementChild;
        if (mock) {
            mock.classList.toggle("mock-light", light);
            mock.classList.toggle("mock-dark", !light);
        }
    }, 80);
}

function videoPreviewLoop() {
    if (closed) return;
    drawPreview();
    requestAnimationFrame(videoPreviewLoop);
}

// ---------------------------------------------------------
// Dragging / resizing
// ---------------------------------------------------------
function cropInPixels(c) {
    return { x: c.x * stageW, y: c.y * stageH, w: c.w * stageW, h: c.h * stageH };
}

function setCropFromPixels(px) {
    crop = { x: px.x / stageW, y: px.y / stageH, w: px.w / stageW, h: px.h / stageH };
    renderFrame();
}

function maxFrameWidth() {
    return Math.min(stageW, stageH * aspect);
}

function resizeAroundCenter(factor) {
    const px = cropInPixels(crop);
    const cx = px.x + px.w / 2;
    const cy = px.y + px.h / 2;
    const maxW = maxFrameWidth();
    const w = clamp(px.w * factor, Math.min(40, maxW), maxW);
    const h = w / aspect;
    setCropFromPixels({ x: clamp(cx - w / 2, 0, stageW - w), y: clamp(cy - h / 2, 0, stageH - h), w, h });
}

frame.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    frame.focus();
    frame.setPointerCapture(e.pointerId);
    drag = {
        handle: e.target.dataset.handle || null,
        startX: e.clientX,
        startY: e.clientY,
        start: cropInPixels(crop)
    };
});

frame.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const s = drag.start;

    if (!drag.handle) {
        // Move
        const x = clamp(s.x + (e.clientX - drag.startX), 0, stageW - s.w);
        const y = clamp(s.y + (e.clientY - drag.startY), 0, stageH - s.h);
        setCropFromPixels({ x, y, w: s.w, h: s.h });
        return;
    }

    // Resize from a corner, keeping the opposite corner fixed and the shape locked
    const right = drag.handle.includes("r");
    const bottom = drag.handle.includes("b");
    const anchorX = right ? s.x : s.x + s.w;
    const anchorY = bottom ? s.y : s.y + s.h;
    const rect = stage.getBoundingClientRect();
    const pointerX = e.clientX - rect.left;
    const pointerY = e.clientY - rect.top;

    const maxW = Math.min(right ? stageW - anchorX : anchorX, (bottom ? stageH - anchorY : anchorY) * aspect);
    let w = Math.max(Math.abs(pointerX - anchorX), Math.abs(pointerY - anchorY) * aspect);
    w = clamp(w, Math.min(40, maxW), maxW);
    const h = w / aspect;
    setCropFromPixels({ x: right ? anchorX : anchorX - w, y: bottom ? anchorY : anchorY - h, w, h });
});

const endDrag = () => { drag = null; };
frame.addEventListener("pointerup", endDrag);
frame.addEventListener("pointercancel", endDrag);

stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    resizeAroundCenter(Math.exp(e.deltaY * 0.0015));
}, { passive: false });

frame.addEventListener("dblclick", () => {
    crop = AxisMedia.defaultCrop(meta.width, meta.height, aspect);
    renderFrame();
});

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        e.preventDefault();
        cancel();
        return;
    }
    if (e.key === "Enter") {
        if (e.target && e.target.tagName === "BUTTON") return; // let the focused button decide
        e.preventDefault();
        save();
        return;
    }
    if (!meta) return;
    const step = e.shiftKey ? 0.05 : 0.01;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
        e.preventDefault();
        crop = { ...crop, x: clamp(crop.x + moves[e.key][0], 0, 1 - crop.w), y: clamp(crop.y + moves[e.key][1], 0, 1 - crop.h) };
        renderFrame();
    } else if (e.key === "+" || e.key === "=") {
        resizeAroundCenter(1.06);
    } else if (e.key === "-") {
        resizeAroundCenter(1 / 1.06);
    }
});

// ---------------------------------------------------------
// Save / cancel
// ---------------------------------------------------------
function close(saved) {
    if (closed) return;
    closed = true;
    if (mediaEl && meta?.kind === "video") mediaEl.pause();
    if (inWindow) {
        window.close();
    } else {
        window.parent.postMessage({ type: "AXIS_CROPPER_CLOSE", saved, target }, "*");
    }
}

async function cancel() {
    if (isFresh && mediaId) {
        try { await AxisMedia.remove(mediaId); } catch { }
    }
    close(false);
}

async function save() {
    if (!meta || closed) return;
    saveBtn.disabled = true;

    const luminance = AxisMedia.sampleLuminance(mediaEl, meta.width, meta.height, crop);
    const media = {
        id: mediaId,
        kind: meta.kind,
        width: meta.width,
        height: meta.height,
        crop: { ...crop },
        isLight: luminance > 0.6,
        enabled: true
    };

    let previousId = null;
    try {
        if (target === "sidebar") {
            const spaces = JSON.parse(localStorage.getItem("spaces")) || [];
            const space = spaces.find(s => String(s.id) === String(spaceId)) || spaces[0];
            if (!space) throw new Error("Space not found");
            space.themeConfig = space.themeConfig || { theme: "custom", font: "default", colors: ["#101a14", "#1f8a55"], customColors: ["#101a14", "#1f8a55"] };
            previousId = space.themeConfig.media?.id || null;
            space.themeConfig.media = media;
            localStorage.setItem("spaces", JSON.stringify(spaces));
        } else if (target === "ntp") {
            const ntp = readNtp();
            previousId = ntp.own.media?.id || null;
            ntp.own.media = media;
            ntp.mode = "own";
            AxisNtpTheme.write(ntp);
        } else {
            // "Match sidebar": remember the new tab's area of the sidebar's file
            const ntp = readNtp();
            ntp.mode = "match";
            ntp.matchMedia = true;
            ntp.matchCrops[mediaId] = { crop: { ...crop }, isLight: media.isLight };
            AxisNtpTheme.write(ntp);
        }
    } catch (e) {
        saveBtn.disabled = false;
        showError("Couldn't save this theme. Please try again.");
        return;
    }

    // Delete the file this replaced, if nothing else uses it
    if (previousId && previousId !== mediaId && !AxisMedia.referencedIds().has(previousId)) {
        try { await AxisMedia.remove(previousId); } catch { }
    }
    close(true);
}

saveBtn.addEventListener("click", save);
cancelBtn.addEventListener("click", cancel);

// ---------------------------------------------------------
// Start
// ---------------------------------------------------------
async function init() {
    const record = mediaId ? await AxisMedia.get(mediaId).catch(() => null) : null;
    if (!record) {
        showError("This image or video couldn't be found. Please upload it again.");
        saveBtn.disabled = true;
        return;
    }
    meta = { kind: record.kind, width: record.width, height: record.height };

    const url = await AxisMedia.getUrl(mediaId);
    mediaEl = document.createElement(meta.kind === "video" ? "video" : "img");
    if (meta.kind === "video") {
        mediaEl.muted = true;
        mediaEl.loop = true;
        mediaEl.autoplay = true;
        mediaEl.playsInline = true;
        mediaEl.addEventListener("loadeddata", () => {
            drawPreview();
            updateMockContrast();
            videoPreviewLoop();
        }, { once: true });
    } else {
        mediaEl.alt = "";
        mediaEl.addEventListener("load", () => {
            drawPreview();
            updateMockContrast();
        }, { once: true });
    }
    mediaEl.src = url;
    stageMedia.appendChild(mediaEl);

    const existing = existingCropForThisMedia();
    crop = existing ? fitCrop(existing) : AxisMedia.defaultCrop(meta.width, meta.height, aspect);

    buildMock();
    layoutStage();
    window.addEventListener("resize", layoutStage);

    window.focus();
    frame.focus();
}

init();
