// Earlier versions saved icon links to Google's icon service. Forget them, so
// showing a pin never tells Google which sites you keep.
(function () {
    for (const key of ["pins", "favorites"]) {
        try {
            const list = JSON.parse(localStorage.getItem(key));
            const old = Array.isArray(list) ? list.filter(p => String(p?.favIconUrl || "").startsWith("https://www.google.com/s2/")) : [];
            if (!old.length) continue;
            old.forEach(p => { p.favIconUrl = ""; });
            localStorage.setItem(key, JSON.stringify(list));
        } catch { }
    }
})();

// =========================================================
// PINNED FOLDERS (shared by the sidebar, Manage Spaces, import and backup)
// ---------------------------------------------------------
// Folders live in localStorage "pinFolders": [{ id, name, spaceId, collapsed }].
// A pin belongs to a folder through pin.folderId.
//
// There's no separate ordering list: the "pins" array order decides
// everything. A folder shows where its first pin is, and its pins show in
// array order. An empty folder shows at the top of the space.
// =========================================================
(function () {
    "use strict";

    const KEY = "pinFolders";

    function read() {
        try {
            const value = JSON.parse(localStorage.getItem(KEY));
            return Array.isArray(value) ? value.filter(f => f && f.id && f.spaceId != null) : [];
        } catch {
            return [];
        }
    }

    function write(folders) {
        localStorage.setItem(KEY, JSON.stringify(folders));
    }

    function newId() {
        return `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    }

    function create(spaceId, name = "New Folder") {
        const folders = read();
        const folder = { id: newId(), name, spaceId: String(spaceId), collapsed: false };
        folders.push(folder);
        write(folders);
        return folder;
    }

    // The order things show in one space's pinned section
    //   [{ type: "pin", pin } | { type: "folder", folder, pins: [...] }]
    function layout(spaceId, pins, folders) {
        const sid = String(spaceId);
        const spaceFolders = folders.filter(f => String(f.spaceId) === sid);
        const byId = new Map(spaceFolders.map(f => [String(f.id), { type: "folder", folder: f, pins: [] }]));
        const entries = [];
        const placed = new Set();

        for (const pin of pins) {
            if (String(pin.spaceId) !== sid) continue;
            const entry = pin.folderId != null ? byId.get(String(pin.folderId)) : null;
            if (!entry) {
                entries.push({ type: "pin", pin });
                continue;
            }
            if (!placed.has(entry)) {
                placed.add(entry);
                entries.push(entry);
            }
            entry.pins.push(pin);
        }
        const empty = spaceFolders.map(f => byId.get(String(f.id))).filter(e => !placed.has(e));
        return [...empty, ...entries];
    }

    // Turns folder names saved by the 0.4 importer (pin.folder = ["Work", "Docs"])
    // into real folders. Sub-folders are merged into their top folder.
    // Also drops folders whose space is gone and folder links that point nowhere.
    function tidy(spaces, pins, folders) {
        let pinsChanged = false;
        let foldersChanged = false;
        const spaceIds = new Set(spaces.map(s => String(s.id)));

        const kept = folders.filter(f => spaceIds.has(String(f.spaceId)));
        if (kept.length !== folders.length) foldersChanged = true;
        folders = kept;

        for (const pin of pins) {
            if (Array.isArray(pin.folder) && pin.folder.length && pin.folderId == null) {
                const name = String(pin.folder[0] || "Folder").slice(0, 80);
                let folder = folders.find(f => String(f.spaceId) === String(pin.spaceId) && f.name === name && f.fromImport);
                if (!folder) {
                    folder = { id: newId(), name, spaceId: String(pin.spaceId), collapsed: false, fromImport: true };
                    folders.push(folder);
                    foldersChanged = true;
                }
                pin.folderId = folder.id;
                pinsChanged = true;
            }
            if (Array.isArray(pin.folder)) {
                delete pin.folder;
                pinsChanged = true;
            }
        }

        const folderIds = new Map(folders.map(f => [String(f.id), String(f.spaceId)]));
        for (const pin of pins) {
            if (pin.folderId == null) continue;
            // A pin moved to another space can't stay in this space's folder
            if (folderIds.get(String(pin.folderId)) !== String(pin.spaceId)) {
                delete pin.folderId;
                pinsChanged = true;
            }
        }
        return { pins, folders, pinsChanged, foldersChanged };
    }

    globalThis.AxisFolders = { KEY, read, write, create, layout, tidy, newId };
})();
