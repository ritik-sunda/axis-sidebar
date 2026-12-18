const board = document.getElementById("spaces-board");
const addBtn = document.getElementById("add-space-btn");

// --- THEME POPOVER CONTROLS ---
function getThemePopoverElements() {
    return {
        popover: document.getElementById("theme-editor-popover"),
        backdrop: document.getElementById("popover-backdrop"),
        frame: document.getElementById("theme-editor-frame")
    };
}

function closeThemePopover() {
    const { popover, backdrop } = getThemePopoverElements();
    if (popover) {
        popover.classList.add("hidden");
        popover.style.display = "none";
    }
    if (backdrop) {
        backdrop.classList.add("hidden");
        backdrop.style.display = "none";
    }
}

function openThemePopover(left, top) {
    const { popover, backdrop } = getThemePopoverElements();
    if (!popover || !backdrop) {
        console.error("Theme popover or backdrop element missing from DOM");
        return;
    }

    popover.style.display = "block";
    backdrop.style.display = "block";
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;

    popover.classList.remove("hidden");
    backdrop.classList.remove("hidden");
}

// Click anywhere outside closes it
document.addEventListener("mousedown", (e) => {
    const { backdrop } = getThemePopoverElements();
    if (e.target === backdrop) {
        e.preventDefault();
        e.stopPropagation();
        closeThemePopover();
    }
});

// Escape key closes it
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeThemePopover();
});

const icons = {
    brush: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/></svg>`,
    move: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="19 9 22 12 19 15"/><polyline points="9 19 12 22 15 19"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`,
    dots: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>`
};

function loadData() {
    const spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    const pins = JSON.parse(localStorage.getItem("pins")) || [];
    return { spaces, pins };
}

function getTextColor(hex) {
    if (!hex || hex === "transparent") return "#ffffff";
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance > 0.5 ? "#000000" : "#ffffff";
}

// Translates pre-built themes into mesh colors for the JS engine
function getThemeColors(config) {
    if (!config) return ["#1e1e2e", "transparent", "transparent"];

    const presetPalette = {
        "ocean": ["#102238", "#1686a3", "#041e2e"],
        "sunset": ["#271428", "#f43f5e", "#facc15"],
        "Forest Mint": ["#2a3a2d", "#86c99d", "#4ade80"],
        "Cyber Neon": ["#1a1a2e", "#a78bfa", "#14b8a6"],
        "default": ["#1e1e2e", "transparent", "transparent"]
    };

    if (presetPalette[config.theme]) {
        return presetPalette[config.theme];
    }
    return config.colors && config.colors.length ? config.colors : ["#22222e"];
}

// Random mesh gradient generator for new spaces
const RANDOM_MESH_PRESETS = [
    ["#1e1e2e", "#4f46e5", "#06b6d4"], // Cyber Indigo
    ["#271428", "#ec4899", "#8b5cf6"], // Sunset Purple
    ["#102238", "#10b981", "#3b82f6"], // Deep Ocean
    ["#2a1810", "#f59e0b", "#ef4444"], // Warm Amber
    ["#1a1a2e", "#8b5cf6", "#14b8a6"], // Cyber Mint
    ["#1f2937", "#6366f1", "#d946ef"]  // Neon Twilight
];

function generateRandomThemeConfig() {
    const palette = RANDOM_MESH_PRESETS[Math.floor(Math.random() * RANDOM_MESH_PRESETS.length)];
    return {
        theme: "custom",
        colors: [...palette],
        customColors: [...palette],
        nodes: [
            { x: 30, y: 30, color: palette[0] },
            { x: 70, y: 30, color: palette[1] || palette[0] },
            { x: 50, y: 70, color: palette[2] || palette[0] }
        ],
        brightness: "1",
        roughness: "0",
        font: "default"
    };
}

// Paints the overall Library background using the active space's theme
function applyGlobalTheme(spaces) {
    const activeSpaceId = localStorage.getItem("activeSpaceId");
    const activeSpace = spaces.find(s => s.id === activeSpaceId) || spaces[0];
    const config = activeSpace?.themeConfig || { theme: "default", colors: ["#1e1e2e"], brightness: "1", roughness: "0", font: "default" };

    const fontMap = {
        "default": "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        "sf-pro": '-apple-system, BlinkMacSystemFont, "SF Pro", "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, sans-serif',
        "serif": "Georgia, 'Times New Roman', serif",
        "monospace": "'Courier New', Courier, monospace",
        "cursive": "'Comic Sans MS', cursive, sans-serif"
    };
    let fontStyle = document.getElementById("dynamic-font-style");
    if (!fontStyle) {
        fontStyle = document.createElement("style");
        fontStyle.id = "dynamic-font-style";
        document.head.appendChild(fontStyle);
    }
    fontStyle.textContent = `* { font-family: ${fontMap[config.font] || fontMap["default"]} !important; }`;

    const colors = getThemeColors(config);
    const textColor = getTextColor(colors[0]);
    const isDark = textColor === "#ffffff";

    document.body.style.backgroundColor = colors[0] || '#1e1e2e';
    document.body.style.backgroundImage = AxisLights.gradient([colors[0], colors[1] || 'transparent', colors[2]], AxisLights.read(config));

    document.documentElement.style.setProperty("--theme-roughness", config.roughness || "0");
    document.documentElement.style.setProperty("--text-main", textColor);
    document.documentElement.style.setProperty("--text-muted", isDark ? "rgba(255, 255, 255, 0.6)" : "rgba(0, 0, 0, 0.6)");
    document.documentElement.style.setProperty("--sc-on-switch", isDark ? "#18181b" : "#ffffff");
    document.documentElement.style.setProperty("--nav-active-bg", isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.05)");

    const theme = config.theme || "default";
    document.body.dataset.theme = theme;

    const bgMedia = config.media && config.media.enabled ? config.media : null;
    syncBackgroundMedia(bgMedia);

    const presetGradients = {
        "ocean": {
            bg: "#102238",
            img: "radial-gradient(circle at 90% 10%, #6d28d955, transparent 55%), radial-gradient(circle at 10% 90%, #14b8a644, transparent 60%), linear-gradient(160deg, rgba(16, 34, 56, 0.75), rgba(22, 78, 99, 0.75))"
        },
        "sunset": {
            bg: "#271428",
            img: "radial-gradient(circle at 90% 10%, #f43f5e55, transparent 55%), radial-gradient(circle at 10% 90%, #facc1544, transparent 60%), linear-gradient(160deg, rgba(39, 20, 40, 0.75), rgba(78, 22, 22, 0.75))"
        },
        "Forest Mint": {
            bg: "#2a3a2d",
            img: "radial-gradient(circle at 90% 10%, #86c99d55, transparent 55%), radial-gradient(circle at 10% 90%, #4ade8044, transparent 60%), linear-gradient(160deg, rgba(42, 58, 45, 0.75), rgba(34, 46, 37, 0.75))"
        },
        "Cyber Neon": {
            bg: "#1a1a2e",
            img: "radial-gradient(circle at 90% 10%, #a78bfa55, transparent 55%), radial-gradient(circle at 10% 90%, #14b8a644, transparent 60%), linear-gradient(160deg, rgba(26, 26, 46, 0.75), rgba(139, 92, 246, 0.75))"
        },
        "default": {
            bg: "#1e1e2e",
            img: "radial-gradient(circle at 50% 0%, rgba(167, 139, 250, 0.08), transparent 70%)"
        }
    };

    if (presetGradients[theme]) {
        document.body.style.backgroundColor = presetGradients[theme].bg;
        document.body.style.backgroundImage = presetGradients[theme].img;
        document.body.style.color = "#ffffff";
    } else {
        const colors = config.customColors || config.colors || ["#1e1e2e"];
        document.body.style.backgroundColor = colors[0];
        document.body.style.backgroundImage = AxisLights.gradient([colors[0], colors[1] || 'transparent', colors[2]], AxisLights.read(config));
        document.body.style.color = getTextColor(colors[0]);
    }

    // With an image/video background, pick text colour from the picture
    if (bgMedia) {
        const light = Boolean(bgMedia.isLight);
        document.body.style.color = light ? "#18181b" : "#ffffff";
        document.documentElement.style.setProperty("--text-main", light ? "#18181b" : "#ffffff");
        document.documentElement.style.setProperty("--text-muted", light ? "rgba(0, 0, 0, 0.6)" : "rgba(255, 255, 255, 0.7)");
        document.documentElement.style.setProperty("--sc-on-switch", light ? "#ffffff" : "#18181b");
        document.documentElement.style.setProperty("--nav-active-bg", light ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.14)");
    }
}

const footerIcons = {
    move: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/></svg>`,
    trash: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>`
};

let draggedSpaceId = null;
let draggedPinId = null;

// Helper to trigger inline rename on a space card header
function triggerInlineRename(header, title, space) {
    const input = document.createElement("input");
    input.type = "text";
    input.className = "space-name-input";
    input.value = space.name;

    let isCommitted = false;
    const commitRename = () => {
        if (isCommitted) return;
        isCommitted = true;

        const newName = input.value.trim();
        if (newName && newName !== space.name) {
            space.name = newName;
            const allSpaces = JSON.parse(localStorage.getItem("spaces")) || [];
            const sIdx = allSpaces.findIndex(s => s.id === space.id);
            if (sIdx !== -1) {
                allSpaces[sIdx].name = newName;
                localStorage.setItem("spaces", JSON.stringify(allSpaces));
                window.dispatchEvent(new Event("storage"));
            }
        }
        renderBoard();
    };

    input.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter") {
            input.blur();
        } else if (evt.key === "Escape") {
            isCommitted = true;
            renderBoard();
        }
    });

    input.addEventListener("blur", commitRename);

    header.replaceChild(input, title);
    input.focus();
    input.select();
}

// =========================================================
// IMAGE / VIDEO THEMES in Manage Spaces
// ---------------------------------------------------------
// This page is preloaded (hidden) in every tab, so pictures/videos are only
// loaded while Manage Spaces is actually open (content.js tells us).
// =========================================================
let manageVisible = window.parent === window;
let boardMediaMounts = [];
let bgMediaKey = null;
let bgMediaMount = null;

function destroyBoardMedia() {
    boardMediaMounts.forEach(m => m && m.destroy());
    boardMediaMounts = [];
}

function whenMediaReady(el, callback) {
    if (el.tagName === "IMG") {
        if (el.complete && el.naturalWidth) callback();
        else el.addEventListener("load", callback, { once: true });
    } else if (el.readyState >= 2) {
        callback();
    } else {
        el.addEventListener("loadeddata", callback, { once: true });
    }
}

async function syncBackgroundMedia(media) {
    const key = media && manageVisible ? media.id + "|" + JSON.stringify(media.crop || {}) : null;
    document.body.classList.toggle("has-media-bg", Boolean(media));
    document.body.classList.toggle("media-light", Boolean(media && media.isLight));
    if (key === bgMediaKey) return;
    bgMediaKey = key;
    if (bgMediaMount) {
        bgMediaMount.destroy();
        bgMediaMount = null;
    }
    if (!key) return;
    const mount = await AxisMedia.mount(document.getElementById("manage-media-bg"), media).catch(() => null);
    if (key !== bgMediaKey) {
        if (mount) mount.destroy();
        return;
    }
    bgMediaMount = mount;
    if (mount) mount.setPlaying(true);
}

window.addEventListener("message", (e) => {
    if (!window.axisFromParent(e) || e.data?.type !== "AXIS_MANAGE_VISIBILITY") return;
    manageVisible = Boolean(e.data.visible);
    renderBoard(); // loads the pictures/videos when shown, drops them when hidden
    if (manageVisible) showManageView(e.data.section === "shortcuts" ? "shortcuts" : "spaces");
    else stopRecordingShortcut();
});

function renderBoard(pendingFocusSpaceId = null) {
    const board = document.getElementById("spaces-board");
    if (!board) return;

    const spaces = JSON.parse(localStorage.getItem("spaces")) || [];
    let pins = JSON.parse(localStorage.getItem("pins")) || [];

    applyGlobalTheme(spaces);

    destroyBoardMedia();
    board.innerHTML = "";

    // 1. Render Each Space Column
    spaces.forEach((space, spaceIndex) => {
        const col = document.createElement("div");
        col.className = "space-column";
        col.dataset.spaceId = space.id;

        const config = space.themeConfig || { theme: "default", colors: ["#22222e"], brightness: "1" };
        const theme = config.theme || "default";
        col.dataset.theme = theme;

        if (theme === "custom") {
            const colors = config.customColors || config.colors || ["#1e1e2e"];
            col.style.setProperty("--card-bg", colors[0] || "#1e1e2e");
            col.style.setProperty("--card-color-2", colors[1] || "transparent");
            col.style.setProperty("--card-color-3", colors[2] || "transparent");
            const lights = AxisLights.read(config);
            col.style.setProperty("--card-l1", `${lights[0].x}% ${lights[0].y}%`);
            col.style.setProperty("--card-l2", `${lights[1].x}% ${lights[1].y}%`);
            col.style.setProperty("--card-s1", AxisLights.size(lights[0]));
            col.style.setProperty("--card-s2", AxisLights.size(lights[1]));
            col.style.color = getTextColor(colors[0]);
        } else {
            col.style.removeProperty("--card-bg");
            col.style.removeProperty("--card-color-2");
            col.style.removeProperty("--card-color-3");
            col.style.removeProperty("--card-l1");
            col.style.removeProperty("--card-l2");
            col.style.removeProperty("--card-s1");
            col.style.removeProperty("--card-s2");
            col.style.color = "#ffffff";
        }

        const columnMedia = config.media && config.media.enabled ? config.media : null;
        if (columnMedia) {
            col.classList.add("has-media");
            col.classList.toggle("media-light", Boolean(columnMedia.isLight));
            col.style.color = columnMedia.isLight ? "#18181b" : "#ffffff";
            if (manageVisible) {
                const layer = document.createElement("div");
                layer.className = "column-media";
                col.prepend(layer);
                AxisMedia.mount(layer, columnMedia).then(mount => {
                    if (!mount) return;
                    if (!layer.isConnected) {
                        mount.destroy();
                        return;
                    }
                    boardMediaMounts.push(mount);
                    mount.setPlaying(true);
                    whenMediaReady(mount.element, () => col.classList.add("media-ready"));
                }).catch(() => { });
            }
        }

        // Drag & Reorder Column Target
        col.addEventListener("dragover", (e) => {
            if (draggedSpaceId && draggedSpaceId !== space.id) {
                e.preventDefault();
                col.classList.add("drag-over");
            }
        });

        col.addEventListener("dragleave", () => {
            col.classList.remove("drag-over");
        });

        col.addEventListener("drop", (e) => {
            col.classList.remove("drag-over");
            if (draggedSpaceId && draggedSpaceId !== space.id) {
                e.preventDefault();
                const fromIdx = spaces.findIndex(s => s.id === draggedSpaceId);
                const toIdx = spaceIndex;
                if (fromIdx !== -1 && toIdx !== -1) {
                    const [moved] = spaces.splice(fromIdx, 1);
                    spaces.splice(toIdx, 0, moved);
                    localStorage.setItem("spaces", JSON.stringify(spaces));
                    window.dispatchEvent(new Event("storage"));
                    renderBoard();
                }
            }
        });

        // --- Header Section ---
        const header = document.createElement("div");
        header.className = "space-column-header";

        const title = document.createElement("h2");
        title.className = "space-name";
        title.textContent = space.name;
        title.title = "Double-click to rename";

        title.addEventListener("dblclick", (e) => {
            e.stopPropagation();
            triggerInlineRename(header, title, space);
        });

        const actions = document.createElement("div");
        actions.className = "space-actions";

        const themeBtn = document.createElement("button");
        themeBtn.type = "button";
        themeBtn.className = "icon-btn";
        themeBtn.innerHTML = (typeof icons !== "undefined" && icons.brush) ? icons.brush : "🎨";
        themeBtn.title = "Edit Theme";

        themeBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();

            localStorage.setItem("activeSpaceId", space.id);

            const { frame } = getThemePopoverElements();
            if (frame) {
                frame.src = "theme-editor.html";
            }

            const rect = col.getBoundingClientRect();
            const popoverWidth = 320;
            const popoverHeight = 480;
            const gap = 12;

            let left = rect.right + gap;
            if (left + popoverWidth > window.innerWidth) {
                left = rect.left - popoverWidth - gap;
            }

            let top = rect.top;
            if (top + popoverHeight > window.innerHeight) {
                top = Math.max(16, window.innerHeight - popoverHeight - 16);
            }

            openThemePopover(Math.max(16, Math.round(left)), Math.round(top));
        });

        if (columnMedia) {
            const badge = document.createElement("span");
            badge.className = "media-badge";
            badge.textContent = columnMedia.kind === "video" ? "Video" : "Image";
            actions.appendChild(badge);
        }
        actions.appendChild(themeBtn);
        header.append(title, actions);
        col.appendChild(header);

        // --- Tabs List Section ---
        const list = document.createElement("div");
        list.className = "tabs-list";

        list.addEventListener("dragover", (e) => {
            if (draggedPinId) {
                e.preventDefault();
            }
        });

        list.addEventListener("drop", (e) => {
            if (draggedPinId) {
                e.preventDefault();
                const pinIdx = pins.findIndex(p => p.id === draggedPinId);
                if (pinIdx !== -1 && pins[pinIdx].spaceId !== space.id) {
                    pins[pinIdx].spaceId = space.id;
                    // Folders belong to one space
                    delete pins[pinIdx].folderId;
                    localStorage.setItem("pins", JSON.stringify(pins));
                    window.dispatchEvent(new Event("storage"));
                    renderBoard();
                }
            }
        });

        // Pins in the order the sidebar shows them, with folder headings
        const rows = [];
        AxisFolders.layout(space.id, pins, AxisFolders.read()).forEach(entry => {
            if (entry.type === "pin") {
                rows.push({ pin: entry.pin });
            } else {
                rows.push({ folder: entry.folder, count: entry.pins.length });
                entry.pins.forEach(p => rows.push({ pin: p, inFolder: true }));
            }
        });

        rows.forEach(({ pin, folder, count, inFolder }) => {
            if (folder) {
                const heading = document.createElement("div");
                heading.className = "folder-row";
                const name = document.createElement("span");
                name.className = "folder-row-name";
                name.textContent = folder.name || "Folder";
                const n = document.createElement("span");
                n.className = "folder-row-count";
                n.textContent = count ? String(count) : "empty";
                heading.append(name, n);
                list.appendChild(heading);
                return;
            }
            const row = document.createElement("div");
            row.className = "tab-row" + (inFolder ? " in-folder" : "");
            row.draggable = true;

            row.addEventListener("dragstart", (e) => {
                draggedPinId = pin.id;
                draggedSpaceId = null;
                row.classList.add("dragging");
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", pin.id);
            });

            row.addEventListener("dragend", () => {
                draggedPinId = null;
                row.classList.remove("dragging");
                document.querySelectorAll(".tab-row").forEach(r => {
                    r.classList.remove("drag-over-top", "drag-over-bottom");
                });
            });

            row.addEventListener("dragover", (e) => {
                if (!draggedPinId || draggedPinId === pin.id) return;
                e.preventDefault();
                const rect = row.getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                if (e.clientY < mid) {
                    row.classList.add("drag-over-top");
                    row.classList.remove("drag-over-bottom");
                } else {
                    row.classList.add("drag-over-bottom");
                    row.classList.remove("drag-over-top");
                }
            });

            row.addEventListener("dragleave", () => {
                row.classList.remove("drag-over-top", "drag-over-bottom");
            });

            row.addEventListener("drop", (e) => {
                if (!draggedPinId || draggedPinId === pin.id) return;
                e.preventDefault();
                e.stopPropagation();

                const rect = row.getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                const placeBefore = e.clientY < mid;

                const fromIdx = pins.findIndex(p => p.id === draggedPinId);
                if (fromIdx !== -1) {
                    const [movedPin] = pins.splice(fromIdx, 1);
                    movedPin.spaceId = space.id;
                    // Dropped next to a tab in a folder: it joins that folder
                    if (pin.folderId != null && String(pin.spaceId) === String(space.id)) movedPin.folderId = pin.folderId;
                    else delete movedPin.folderId;

                    const targetIdx = pins.findIndex(p => p.id === pin.id);
                    const insertIdx = placeBefore ? targetIdx : targetIdx + 1;
                    pins.splice(insertIdx, 0, movedPin);

                    localStorage.setItem("pins", JSON.stringify(pins));
                    window.dispatchEvent(new Event("storage"));
                    renderBoard();
                }
            });

            const content = document.createElement("div");
            content.className = "tab-row-content";

            const icon = document.createElement("img");
            icon.className = "tab-icon";
            icon.src = pin.favIconUrl || `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pin.url)}&size=32`;
            icon.onerror = () => {
                icon.onerror = null;
                try {
                    const host = new URL(pin.url).hostname;
                    if (host) icon.src = `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(pin.url)}&size=32`;
                } catch (e) { }
            };

            const titleSpan = document.createElement("span");
            titleSpan.className = "tab-title";
            titleSpan.textContent = pin.name;

            content.append(icon, titleSpan);

            const closeBtn = document.createElement("button");
            closeBtn.type = "button";
            closeBtn.className = "tab-close-btn";
            closeBtn.innerHTML = "×";
            closeBtn.title = "Remove Pin";

            closeBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                pins = pins.filter(p => p.id !== pin.id);
                localStorage.setItem("pins", JSON.stringify(pins));
                window.dispatchEvent(new Event("storage"));
                renderBoard();
            });

            row.append(content, closeBtn);
            list.appendChild(row);
        });

        col.appendChild(list);

        // --- Space Footer Section ---
        const footer = document.createElement("div");
        footer.className = "space-footer";

        const moveHandle = document.createElement("div");
        moveHandle.className = "icon-btn drag-handle";
        moveHandle.innerHTML = footerIcons.move;
        moveHandle.title = "Drag to reorder space";
        moveHandle.draggable = true;

        moveHandle.addEventListener("dragstart", (e) => {
            draggedSpaceId = space.id;
            draggedPinId = null;
            col.classList.add("dragging");
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", space.id);
        });

        moveHandle.addEventListener("dragend", () => {
            draggedSpaceId = null;
            col.classList.remove("dragging");
            document.querySelectorAll(".space-column").forEach(c => c.classList.remove("drag-over"));
        });

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "icon-btn delete-space-btn";
        deleteBtn.innerHTML = footerIcons.trash;
        deleteBtn.title = `Delete "${space.name}"`;

        deleteBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (spaces.length <= 1) {
                alert("You cannot delete the only remaining space.");
                return;
            }
            if (confirm(`Are you sure you want to delete the space "${space.name}" and all its pinned tabs?`)) {
                const remainingSpaces = spaces.filter(s => s.id !== space.id);
                const remainingPins = pins.filter(p => p.spaceId !== space.id);

                const currentActive = localStorage.getItem("activeSpaceId");
                if (currentActive === space.id) {
                    localStorage.setItem("activeSpaceId", remainingSpaces[0].id);
                }

                localStorage.setItem("spaces", JSON.stringify(remainingSpaces));
                localStorage.setItem("pins", JSON.stringify(remainingPins));
                window.dispatchEvent(new Event("storage"));
                renderBoard();
            }
        });

        footer.append(moveHandle, deleteBtn);
        col.appendChild(footer);
        board.appendChild(col);

        // If this is the newly created space, auto-trigger inline rename
        if (pendingFocusSpaceId && space.id === pendingFocusSpaceId) {
            requestAnimationFrame(() => {
                triggerInlineRename(header, title, space);
                col.scrollIntoView({ behavior: "smooth", inline: "center" });
            });
        }
    });
}

// Instant Creation with Random Theme & In-Place Rename
addBtn.addEventListener("click", () => {
    const { spaces } = loadData();
    const newId = crypto.randomUUID ? crypto.randomUUID() : "space-" + Date.now();
    const defaultName = `Space ${spaces.length + 1}`;

    const newSpace = {
        id: newId,
        name: defaultName,
        themeConfig: generateRandomThemeConfig()
    };

    spaces.push(newSpace);
    localStorage.setItem("spaces", JSON.stringify(spaces));
    // Set the new space as active so the sidebar immediately focuses it
    localStorage.setItem("activeSpaceId", newId);
    window.dispatchEvent(new Event("storage"));

    // Render board and pass newId to immediately focus its inline rename input
    renderBoard(newId);
});

window.addEventListener("storage", (e) => {
    if (e.key === "spaces" || e.key === "pins" || e.key === "activeSpaceId" || e.key === "pinFolders") {
        renderBoard();
    }
});

// --- Bottom-Left Back Arrow Navigation (Closes Overlay like Theme Editor) ---
function closeManageOverlay() {
    if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "CLOSE_MANAGE_SPACES" }, "*");
    } else if (window.history.length > 1) {
        window.history.back();
    } else {
        window.close();
    }
}

document.getElementById("nav-backup")?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "OPEN_IMPORT", section: "backup" }).catch(() => { });
});

// Import from Arc, other browsers or Chrome (opens its own tab)
document.getElementById("nav-import")?.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "OPEN_IMPORT" }).catch(() => { });
});

const closeManageBtn = document.getElementById("close-manage-btn");
if (closeManageBtn) {
    closeManageBtn.addEventListener("click", closeManageOverlay);
}

// Escape key closes Manage Spaces overlay as well
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
        const { popover } = getThemePopoverElements();
        // If theme editor popover inside manage spaces is open, close that first; otherwise close manage overlay
        if (popover && !popover.classList.contains("hidden") && popover.style.display !== "none") {
            closeThemePopover();
        } else {
            closeManageOverlay();
        }
    }
});

renderBoard();
// The theme editor popover in here can't show the image/video area selector
// itself: pass the request up to the page (content.js shows it as an overlay),
// or open it as its own window when Manage Spaces isn't inside a page.
window.addEventListener("message", (e) => {
    const frame = document.getElementById("theme-editor-frame");
    if (!frame || e.source !== frame.contentWindow || e.data?.type !== "OPEN_MEDIA_CROPPER") return;
    closeThemePopover();
    if (window.parent && window.parent !== window) {
        window.parent.postMessage(e.data, "*");
    } else {
        const query = new URLSearchParams({
            media: String(e.data.mediaId || ""),
            target: "sidebar",
            space: String(e.data.spaceId || ""),
            aspect: String(270 / 780),
            fresh: e.data.fresh ? "1" : "0"
        });
        window.axisOpenWindow({
            url: chrome.runtime.getURL("media-cropper.html") + "?" + query.toString(),
            type: "popup",
            width: 1100,
            height: 760
        });
    }
});


// =========================================================
// KEYBOARD SHORTCUTS VIEW
// ---------------------------------------------------------
// Every Axis shortcut: click one, press the keys you want. They're Axis's
// own (shortcuts.js), so they work on websites and in Axis. Chrome's
// shortcuts for the same actions keep working everywhere and are shown for
// each one; those can only be changed on chrome://extensions/shortcuts.
// =========================================================
const spacesView = document.querySelector(".board-area");
const shortcutsView = document.getElementById("shortcuts-view");
const scList = document.getElementById("sc-list");
let chromeShortcuts = {};
let scState = null;
let scRecording = null; // { kind: "action" | "peek", id, chip, error }

function showManageView(name) {
    const shortcuts = name === "shortcuts";
    if (!shortcuts) stopRecordingShortcut();
    spacesView.hidden = shortcuts;
    shortcutsView.hidden = !shortcuts;
    document.getElementById("nav-spaces").classList.toggle("active", !shortcuts);
    document.getElementById("nav-shortcuts").classList.toggle("active", shortcuts);
    for (const [id, on] of [["nav-spaces", !shortcuts], ["nav-shortcuts", shortcuts]]) {
        if (on) document.getElementById(id).setAttribute("aria-current", "page");
        else document.getElementById(id).removeAttribute("aria-current");
    }
    if (shortcuts) renderShortcuts();
}

document.getElementById("nav-spaces").addEventListener("click", () => showManageView("spaces"));
document.getElementById("nav-shortcuts").addEventListener("click", () => showManageView("shortcuts"));
document.getElementById("sc-open-chrome").addEventListener("click", () => {
    chrome.tabs.create({ url: "chrome://extensions/shortcuts", active: true }).catch(() => { });
});

async function loadShortcutState() {
    scState = await AxisShortcuts.read();
    try {
        const commands = await chrome.commands.getAll();
        chromeShortcuts = Object.fromEntries(commands.filter(c => c.shortcut).map(c => [c.name, c.shortcut]));
    } catch {
        chromeShortcuts = {};
    }
}

async function renderShortcuts() {
    await loadShortcutState();
    scList.textContent = "";
    for (const action of AxisShortcuts.ACTIONS) {
        const own = scState.shortcuts[action.id];
        const fromChrome = chromeShortcuts[action.id] || "";

        const row = document.createElement("div");
        row.className = "sc-row";
        const text = document.createElement("div");
        text.className = "sc-text";
        const name = document.createElement("div");
        name.className = "sc-name";
        name.textContent = action.name;
        const note = document.createElement("div");
        note.className = "sc-note";
        if (own && fromChrome) note.textContent = `Chrome's ${fromChrome} also works, everywhere.`;
        else if (!own && fromChrome) note.textContent = "Set in Chrome. Click it to use different keys.";
        else if (!own) note.textContent = "No shortcut yet.";
        text.append(name, note);

        const controls = document.createElement("div");
        controls.className = "sc-controls";
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "sc-reset";
        reset.title = fromChrome ? `Remove (back to Chrome's ${fromChrome})` : "Remove this shortcut";
        reset.setAttribute("aria-label", `Remove the shortcut for ${action.name}`);
        reset.textContent = "↺";
        reset.hidden = !own;
        reset.addEventListener("click", async () => {
            await AxisShortcuts.saveShortcut(action.id, null);
            renderShortcuts();
        });
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "sc-key";
        chip.dataset.action = action.id;
        chip.textContent = own ? AxisShortcuts.format(own) : (fromChrome || "Set shortcut");
        chip.classList.toggle("from-chrome", !own && Boolean(fromChrome));
        chip.classList.toggle("empty", !own && !fromChrome);
        chip.setAttribute("aria-label", `${action.name}: ${chip.textContent}. Click to change.`);
        chip.addEventListener("click", () => startRecordingShortcut("action", action.id, chip));
        controls.append(reset, chip);
        row.append(text, controls);

        const error = document.createElement("p");
        error.className = "sc-error";
        error.hidden = true;
        error.dataset.for = action.id;
        scList.append(row, error);
    }

    // Peek: point + key (default), or press and hold
    const mode = scState.peekMode;
    document.querySelectorAll("[data-peek-mode]").forEach(btn => {
        btn.setAttribute("aria-checked", String(btn.dataset.peekMode === mode));
    });
    document.getElementById("sc-peek-row").hidden = mode !== "enter";
    document.getElementById("sc-hold-row").hidden = mode !== "hold";
    const peekChip = document.getElementById("sc-peek-key");
    peekChip.textContent = AxisShortcuts.format(scState.peekKey);
    peekChip.classList.remove("from-chrome", "empty");
    const isDefault = AxisShortcuts.same(scState.peekKey, AxisShortcuts.PEEK_DEFAULT_KEY);
    document.getElementById("sc-peek-reset").hidden = isDefault;
    document.getElementById("sc-peek-note").textContent =
        "Opens the link under the pointer in a Peek. Does nothing while you're typing.";
    document.getElementById("sc-peek-error").hidden = true;
}

document.querySelectorAll("[data-peek-mode]").forEach(btn => {
    btn.addEventListener("click", async () => {
        await chrome.storage.local.set({ [AxisShortcuts.PEEK_MODE_KEY]: btn.dataset.peekMode });
        renderShortcuts();
    });
});
document.getElementById("sc-peek-key").addEventListener("click", (e) => {
    startRecordingShortcut("peek", "peek", e.currentTarget);
});
document.getElementById("sc-peek-reset").addEventListener("click", async () => {
    await chrome.storage.local.remove(AxisShortcuts.PEEK_KEY_KEY);
    renderShortcuts();
});

function showShortcutError(rec, text) {
    const error = rec.kind === "peek"
        ? document.getElementById("sc-peek-error")
        : scList.querySelector(`.sc-error[data-for="${rec.id}"]`);
    if (!error) return;
    error.textContent = text || "";
    error.hidden = !text;
}

function startRecordingShortcut(kind, id, chip) {
    if (scRecording && scRecording.chip === chip) return stopRecordingShortcut(true);
    stopRecordingShortcut(true);
    scRecording = { kind, id, chip, label: chip.textContent };
    AxisShortcuts.recording = true;
    chip.classList.add("recording");
    chip.textContent = "Press keys…";
    showShortcutError(scRecording, "");
}

function stopRecordingShortcut(restore) {
    const rec = scRecording;
    scRecording = null;
    AxisShortcuts.recording = false;
    if (!rec) return;
    rec.chip.classList.remove("recording");
    if (restore) rec.chip.textContent = rec.label;
}

async function saveRecordedShortcut(rec, sc) {
    if (rec.kind === "peek") {
        await chrome.storage.local.set({ [AxisShortcuts.PEEK_KEY_KEY]: sc });
    } else {
        // The same keys can only do one thing: take them from another action
        for (const other of AxisShortcuts.ACTIONS) {
            if (other.id !== rec.id && AxisShortcuts.same(scState.shortcuts[other.id], sc)) {
                await AxisShortcuts.saveShortcut(other.id, null);
            }
        }
        await AxisShortcuts.saveShortcut(rec.id, sc);
    }
    await renderShortcuts();
    const chip = rec.kind === "peek" ? document.getElementById("sc-peek-key") : scList.querySelector(`.sc-key[data-action="${rec.id}"]`);
    chip?.classList.add("saved");
    setTimeout(() => chip?.classList.remove("saved"), 650);
}

window.addEventListener("keydown", (e) => {
    const rec = scRecording;
    if (!rec || !e.isTrusted) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    if (e.key === "Escape" && bare) return stopRecordingShortcut(true);
    if ((e.key === "Backspace" || e.key === "Delete") && bare) {
        stopRecordingShortcut(false);
        if (rec.kind === "peek") chrome.storage.local.remove(AxisShortcuts.PEEK_KEY_KEY).then(renderShortcuts);
        else AxisShortcuts.saveShortcut(rec.id, null).then(renderShortcuts);
        return;
    }
    const sc = AxisShortcuts.fromEvent(e);
    if (!sc) {
        // Only modifiers so far: show them
        rec.chip.textContent = (AxisShortcuts.formatHeld(e) || "Press keys") + "…";
        return;
    }
    const problem = rec.kind === "peek" ? AxisShortcuts.checkPeek(sc) : AxisShortcuts.checkAction(sc);
    if (problem) {
        rec.chip.textContent = "Press keys…";
        return showShortcutError(rec, problem);
    }
    // Keys already used by the other kind of shortcut
    if (rec.kind === "action" && scState.peekMode === "enter" && AxisShortcuts.same(scState.peekKey, sc)) {
        rec.chip.textContent = "Press keys…";
        return showShortcutError(rec, "Those keys open links in Peek. Pick others.");
    }
    if (rec.kind === "peek") {
        const taken = AxisShortcuts.ACTIONS.find(a => AxisShortcuts.same(scState.shortcuts[a.id], sc));
        if (taken) {
            rec.chip.textContent = "Press keys…";
            return showShortcutError(rec, `Those keys are used for "${taken.name}". Pick others.`);
        }
    }
    stopRecordingShortcut(false);
    rec.chip.textContent = AxisShortcuts.format(sc);
    saveRecordedShortcut(rec, sc);
}, true);

window.addEventListener("keyup", (e) => {
    if (scRecording && !AxisShortcuts.fromEvent(e)) {
        // Let go of the modifiers without a key
        const held = AxisShortcuts.formatHeld(e);
        scRecording.chip.textContent = held ? held + "…" : "Press keys…";
    }
}, true);

// Clicking anywhere else, or leaving the window, cancels recording
document.addEventListener("pointerdown", (e) => {
    if (scRecording && !scRecording.chip.contains(e.target)) stopRecordingShortcut(true);
}, true);
window.addEventListener("blur", () => stopRecordingShortcut(true));

chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || shortcutsView.hidden || scRecording) return;
    if (changes[AxisShortcuts.STORE_KEY] || changes[AxisShortcuts.PEEK_MODE_KEY] || changes[AxisShortcuts.PEEK_KEY_KEY]) renderShortcuts();
});

// Opened straight to the shortcuts (its own window from the side panel)
if (location.hash === "#shortcuts") showManageView("shortcuts");