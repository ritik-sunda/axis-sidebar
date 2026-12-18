// =========================================================
// AXIS IMPORT: SOURCES
// ---------------------------------------------------------
// Turns another browser's data into one "plan" the import page shows:
//
//   plan = { source, label, groups: [group], notes: [string] }
//   group = {
//     id, kind: "favorites" | "space" | "folder" | "tabs",
//     title, emoji?, colors?: [[r,g,b]], intensity?, profile?,
//     items: [{ id, title, url, folder: [names], keepTitle }],
//     folders: number of folders flattened into this group,
//     node?: bookmark folder it came from (so it can be split by folder),
//     defaultTarget: "favorites" | "new" | "skip" | "active"
//   }
//
// Everything is read on this computer. Nothing is uploaded.
// =========================================================
(function () {
    "use strict";

    const IMPORTABLE_PROTOCOLS = new Set(["http:", "https:", "file:"]);
    const ARC_DEFAULT_SPACE_ID = "thebrowser.company.defaultPersonalSpaceID";
    const MAX_DEPTH = 40;
    const MAX_COLORS = 3;

    class ImportError extends Error { }

    let nextId = 1;
    const newId = (prefix) => `${prefix}${nextId++}`;

    function cleanUrl(raw) {
        if (typeof raw !== "string" || !raw.trim()) return null;
        try {
            const url = new URL(raw.trim());
            return IMPORTABLE_PROTOCOLS.has(url.protocol) ? url.href : null;
        } catch {
            return null;
        }
    }

    function hostOf(url) {
        try {
            return new URL(url).hostname.replace(/^www\./, "");
        } catch {
            return "";
        }
    }

    function makeItem(title, url, folder = [], keepTitle = true) {
        const clean = cleanUrl(url);
        if (!clean) return null;
        const name = typeof title === "string" ? title.trim() : "";
        return { id: newId("i"), title: name || hostOf(clean) || clean, url: clean, folder, keepTitle };
    }

    // ---------------------------------------------------------
    // ARC: StorableSidebar.json
    // ---------------------------------------------------------
    // Arc saves Swift dictionaries as flat lists that alternate key and value,
    // e.g. [id, item, id, item] or ["pinned", containerId, "unpinned", id].
    // Keys can be plain strings or one-key objects like { "pinned": {} }.
    function keyName(key) {
        if (typeof key === "string") return key;
        if (key && typeof key === "object") return Object.keys(key)[0] || null;
        return null;
    }

    function pairs(list) {
        const out = [];
        if (!Array.isArray(list)) return out;
        for (let i = 0; i + 1 < list.length; i += 2) out.push([list[i], list[i + 1]]);
        return out;
    }

    function objectsIn(list) {
        return Array.isArray(list) ? list.filter(v => v && typeof v === "object" && !Array.isArray(v)) : [];
    }

    function arcColor(c) {
        if (!c || typeof c !== "object") return null;
        const channels = [c.red, c.green, c.blue];
        if (!channels.every(v => typeof v === "number" && Number.isFinite(v))) return null;
        if (typeof c.alpha === "number" && c.alpha <= 0.01) return null;
        // Arc uses extended sRGB, so values can go a little past 0..1
        return channels.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255));
    }

    function arcSpaceTheme(space) {
        const theme = { colors: [], intensity: null };
        const style = space?.customInfo?.windowTheme?.background?.single?._0?.style?.color?._0;
        if (!style || typeof style !== "object") return theme;

        let candidates = [];
        let modifiers = null;
        if (style.blendedSingleColor) {
            candidates = [style.blendedSingleColor._0?.color];
            modifiers = style.blendedSingleColor._0?.modifiers;
        } else if (style.blendedGradient) {
            const g = style.blendedGradient._0 || {};
            candidates = [...(g.baseColors || []), ...(g.overlayColors || [])];
            modifiers = g.modifiers;
        } else {
            // Unknown layout from a newer Arc: take any colours we can find
            const walk = (node, depth) => {
                if (!node || typeof node !== "object" || depth > MAX_DEPTH) return;
                if ("red" in node && "green" in node && "blue" in node) {
                    candidates.push(node);
                    return;
                }
                Object.values(node).forEach(v => walk(v, depth + 1));
            };
            walk(style, 0);
        }

        const seen = new Set();
        for (const candidate of candidates) {
            const rgb = arcColor(candidate);
            if (!rgb || seen.has(rgb.join())) continue;
            seen.add(rgb.join());
            theme.colors.push(rgb);
            if (theme.colors.length >= MAX_COLORS) break;
        }
        if (typeof modifiers?.intensityFactor === "number") theme.intensity = modifiers.intensityFactor;
        return theme;
    }

    function arcEmoji(space) {
        const icon = space?.customInfo?.iconType;
        if (typeof icon?.emoji_v2 === "string" && icon.emoji_v2.trim()) return icon.emoji_v2.trim();
        if (Number.isInteger(icon?.emoji)) {
            try { return String.fromCodePoint(icon.emoji); } catch { }
        }
        return "";
    }

    function arcProfile(marker) {
        const dir = marker?.custom?._0?.directoryBasename;
        return typeof dir === "string" && dir ? dir : "Default";
    }

    function findArcMainSidebars(containers) {
        // Current files: [{ global: {} }, mainSidebar, { littleBrowser: ... }, littleArcSidebar, ...]
        const mains = pairs(containers)
            .filter(([kind, c]) => keyName(kind) === "global" && c && Array.isArray(c.items))
            .map(([, c]) => c);
        if (mains.length) return mains;
        // Older files: the first container that has spaces with pinned lists
        const fallback = objectsIn(containers).find(c =>
            Array.isArray(c.items) && objectsIn(c.spaces).some(s => s.containerIDs || s.newContainerIDs));
        return fallback ? [fallback] : [];
    }

    function parseArc(json) {
        const containers = json?.sidebar?.containers;
        if (!Array.isArray(containers)) {
            throw new ImportError("This file isn't Arc's sidebar. Pick the file called StorableSidebar.json.");
        }
        const mains = findArcMainSidebars(containers);
        if (!mains.length) throw new ImportError("Couldn't find any spaces in this Arc file.");

        const plan = { source: "arc", label: "Arc", groups: [], notes: [] };
        const favorites = { id: newId("g"), kind: "favorites", title: "Favorites", items: [], folders: 0, defaultTarget: "favorites" };
        let liveFolders = 0;
        let otherSkipped = 0;

        for (const container of mains) {
            const items = new Map();
            objectsIn(container.items).forEach(item => {
                if (typeof item.id === "string") items.set(item.id, item);
            });

            const childrenOf = (parentId) => {
                const parent = items.get(parentId);
                let kids = Array.isArray(parent?.childrenIds)
                    ? parent.childrenIds.map(id => items.get(id)).filter(Boolean)
                    : [];
                if (!kids.length) kids = [...items.values()].filter(it => it.parentID === parentId);
                return kids;
            };

            // Flattens folders (keeping their names on each tab) and split views
            const collect = (parentId, path, depth, out, counts) => {
                if (depth > MAX_DEPTH) return;
                for (const item of childrenOf(parentId)) {
                    const data = item.data || {};
                    if (data.tab) {
                        const renamed = typeof item.title === "string" && item.title.trim();
                        const made = makeItem(renamed || data.tab.savedTitle, data.tab.savedURL, path, true);
                        if (made) out.push(made);
                    } else if (data.list) {
                        if (data.list.automaticLiveFolderData) {
                            liveFolders++;
                            continue;
                        }
                        counts.folders++;
                        const name = (typeof item.title === "string" && item.title.trim()) || "Folder";
                        collect(item.id, [...path, name], depth + 1, out, counts);
                    } else if (data.splitView) {
                        collect(item.id, path, depth + 1, out, counts);
                    } else if (item.childrenIds?.length) {
                        collect(item.id, path, depth + 1, out, counts);
                    } else {
                        otherSkipped++;
                    }
                }
            };

            // Favorites ("top apps"), one list per Arc profile
            const topIds = pairs(container.topAppsContainerIDs)
                .filter(([, id]) => typeof id === "string")
                .map(([marker, id]) => ({ id, profile: arcProfile(marker) }));
            if (!topIds.length) {
                items.forEach(it => {
                    if (it.data?.itemContainer?.containerType?.topApps) topIds.push({ id: it.id, profile: "Default" });
                });
            }
            topIds.forEach(({ id }) => {
                const counts = { folders: 0 };
                collect(id, [], 0, favorites.items, counts);
            });

            // Spaces, in Arc's order
            objectsIn(container.spaces).forEach(space => {
                const ids = [...pairs(space.containerIDs), ...pairs(space.newContainerIDs)];
                const pinnedId = ids.find(([kind, id]) => keyName(kind) === "pinned" && typeof id === "string")?.[1];
                if (!pinnedId && !space.title) return; // Little Arc / empty helper spaces

                const counts = { folders: 0 };
                const groupItems = [];
                if (pinnedId) collect(pinnedId, [], 0, groupItems, counts);

                const theme = arcSpaceTheme(space);
                const spaceIndex = plan.groups.length + 1;
                const title = (typeof space.title === "string" && space.title.trim())
                    || (space.id === ARC_DEFAULT_SPACE_ID ? "Personal" : `Space ${spaceIndex}`);

                plan.groups.push({
                    id: newId("g"),
                    kind: "space",
                    title,
                    emoji: arcEmoji(space),
                    colors: theme.colors,
                    intensity: theme.intensity,
                    profile: arcProfile(space.profile),
                    items: groupItems,
                    folders: counts.folders,
                    defaultTarget: "new"
                });
            });
        }

        // Same favourite saved in two profiles: keep one
        const seen = new Set();
        favorites.items = favorites.items.filter(it => !seen.has(it.url) && seen.add(it.url));
        if (favorites.items.length) plan.groups.unshift(favorites);

        const profiles = new Set(plan.groups.filter(g => g.kind === "space").map(g => g.profile));
        if (profiles.size <= 1) plan.groups.forEach(g => delete g.profile);

        if (liveFolders) plan.notes.push(`${liveFolders} live folder${liveFolders === 1 ? "" : "s"} skipped (they fill themselves in Arc).`);
        if (otherSkipped) plan.notes.push(`${otherSkipped} note${otherSkipped === 1 ? "" : "s"} or easel${otherSkipped === 1 ? "" : "s"} skipped (only web pages can be pinned).`);
        if (!plan.groups.length) throw new ImportError("This Arc file has no spaces or pinned tabs to import.");
        return plan;
    }

    // ---------------------------------------------------------
    // BOOKMARKS: one tree format for HTML exports and Chrome
    //   node = { type: "folder", title, children, container? } | { type: "link", title, url }
    // ---------------------------------------------------------
    const CONTAINER_NAMES = new Set([
        "bookmarks bar", "bookmarks toolbar", "bookmarks menu", "other bookmarks", "mobile bookmarks",
        "favorites bar", "favourites bar", "other favorites", "other favourites", "mobile favorites",
        "favorites", "favourites", "speed dial"
    ]);

    function isContainer(node) {
        return node.type === "folder" && (node.container || CONTAINER_NAMES.has(node.title.trim().toLowerCase()));
    }

    function flattenFolder(folder, path, out, counts, depth = 0) {
        if (depth > MAX_DEPTH) return;
        for (const child of folder.children) {
            if (child.type === "link") {
                const made = makeItem(child.title, child.url, path, true);
                if (made) out.push(made);
            } else {
                counts.folders++;
                flattenFolder(child, [...path, child.title || "Folder"], out, counts, depth + 1);
            }
        }
    }

    function groupFromFolder(folder, { looseOnly = false, title, defaultTarget }) {
        const items = [];
        const counts = { folders: 0 };
        if (looseOnly) {
            folder.children.filter(c => c.type === "link").forEach(c => {
                const made = makeItem(c.title, c.url, [], true);
                if (made) items.push(made);
            });
        } else {
            flattenFolder(folder, [], items, counts);
        }
        if (!items.length) return null;
        return {
            id: newId("g"),
            kind: "folder",
            title: title || folder.title || "Bookmarks",
            items,
            folders: counts.folders,
            node: looseOnly ? null : folder,
            canSplit: !looseOnly && folder.children.some(c => c.type === "folder"),
            defaultTarget
        };
    }

    // One group per folder near the top. Browser containers ("Bookmarks bar"…)
    // are opened up so each folder inside becomes its own choice.
    function groupsFromTree(topNodes) {
        const groups = [];
        const looseRoot = { type: "folder", title: "Bookmarks", children: topNodes.filter(n => n.type === "link") };
        const loose = groupFromFolder(looseRoot, { looseOnly: true, defaultTarget: "skip" });
        if (loose) groups.push(loose);

        for (const node of topNodes) {
            if (node.type !== "folder") continue;
            if (isContainer(node)) {
                const own = groupFromFolder(node, { looseOnly: true, defaultTarget: "skip" });
                if (own) groups.push(own);
                node.children.filter(c => c.type === "folder").forEach(sub => {
                    const g = groupFromFolder(sub, { defaultTarget: "skip" });
                    if (g) groups.push(g);
                });
            } else {
                // A plain folder at the very top (e.g. Arc exports: one folder per space)
                const g = groupFromFolder(node, { defaultTarget: "new" });
                if (g) groups.push(g);
            }
        }

        // Don't pre-select a wall of new spaces
        const preselected = groups.filter(g => g.defaultTarget === "new");
        if (preselected.length > 12) preselected.forEach(g => (g.defaultTarget = "skip"));
        return groups;
    }

    // Replaces a folder group with one group per sub-folder (+ its loose links)
    function splitGroup(group) {
        if (!group?.node) return [group];
        const parts = [];
        const own = groupFromFolder(group.node, { looseOnly: true, defaultTarget: group.defaultTarget });
        if (own) parts.push(own);
        group.node.children.filter(c => c.type === "folder").forEach(sub => {
            const g = groupFromFolder(sub, { defaultTarget: group.defaultTarget });
            if (g) parts.push(g);
        });
        return parts.length ? parts : [group];
    }

    // Netscape bookmark file: what Safari, Firefox, Zen, Edge, Brave, Chrome… export
    function readBookmarkDl(dl, depth = 0) {
        const nodes = [];
        if (!dl || depth > MAX_DEPTH) return nodes;
        const entries = [...dl.children].flatMap(el => (el.tagName === "P" ? [...el.children] : [el]));
        for (const el of entries) {
            if (el.tagName !== "DT") continue;
            const link = el.querySelector(":scope > a");
            const heading = el.querySelector(":scope > h3");
            if (heading) {
                let list = el.querySelector(":scope > dl");
                if (!list) {
                    const next = el.nextElementSibling;
                    if (next?.tagName === "DL") list = next;
                    else if (next?.tagName === "DD") list = next.querySelector(":scope > dl");
                }
                nodes.push({
                    type: "folder",
                    title: heading.textContent.trim(),
                    container: heading.hasAttribute("personal_toolbar_folder") || heading.hasAttribute("unfiled_bookmarks_folder"),
                    children: readBookmarkDl(list, depth + 1)
                });
            } else if (link) {
                nodes.push({ type: "link", title: link.textContent.trim(), url: link.getAttribute("href") || "" });
            }
        }
        return nodes;
    }

    function parseBookmarksHtml(text) {
        if (!/<dl[\s>]/i.test(text) || !/<a\s[^>]*href/i.test(text)) {
            throw new ImportError("This file has no bookmarks in it. Export bookmarks as HTML from your browser and pick that file.");
        }
        const doc = new DOMParser().parseFromString(text, "text/html");
        const topNodes = readBookmarkDl(doc.querySelector("dl"));
        const groups = groupsFromTree(topNodes);
        if (!groups.length) throw new ImportError("Couldn't find any web pages in this bookmarks file.");
        return { source: "bookmarks-file", label: "Bookmarks file", groups, notes: [] };
    }

    // ---------------------------------------------------------
    // CHROME: bookmarks and open tabs (no new permissions needed)
    // ---------------------------------------------------------
    function chromeNodeToTree(node) {
        if (node.url) return { type: "link", title: node.title || "", url: node.url };
        return { type: "folder", title: node.title || "Folder", children: (node.children || []).map(chromeNodeToTree) };
    }

    async function readChromeBookmarks() {
        const [root] = await chrome.bookmarks.getTree();
        const top = (root?.children || []).map(n => ({ ...chromeNodeToTree(n), container: true }));
        const groups = groupsFromTree(top);
        if (!groups.length) throw new ImportError("Chrome has no bookmarks to import yet.");
        return { source: "chrome-bookmarks", label: "Chrome bookmarks", groups, notes: [] };
    }

    async function readChromeTabs() {
        const tabs = await chrome.tabs.query({});
        const ownPrefix = chrome.runtime.getURL("");
        const usable = tabs.filter(t => {
            const url = t.url || t.pendingUrl || "";
            return cleanUrl(url) && !url.startsWith(ownPrefix);
        });
        const seen = new Set();
        const toItems = list => list
            .filter(t => {
                const key = t.url || t.pendingUrl;
                return !seen.has(key) && seen.add(key);
            })
            .map(t => makeItem(t.title, t.url || t.pendingUrl, [], false))
            .filter(Boolean);

        const groups = [];
        const pinned = toItems(usable.filter(t => t.pinned));
        if (pinned.length) {
            groups.push({ id: newId("g"), kind: "tabs", title: "Pinned in Chrome", items: pinned, folders: 0, defaultTarget: "active" });
        }
        const open = toItems(usable.filter(t => !t.pinned));
        if (open.length) {
            groups.push({ id: newId("g"), kind: "tabs", title: "Other open tabs", items: open, folders: 0, defaultTarget: "skip" });
        }
        if (!groups.length) throw new ImportError("No web pages are open in Chrome right now.");
        return { source: "chrome-tabs", label: "Chrome tabs", groups, notes: [] };
    }

    // ---------------------------------------------------------
    // FILES: work out what was picked, whichever box it was dropped on
    // ---------------------------------------------------------
    async function readFile(file) {
        if (!file) throw new ImportError("No file was picked.");
        if (file.size > 80 * 1024 * 1024) throw new ImportError("That file is too big to be a sidebar or bookmarks file.");
        const text = await file.text();
        const start = text.trimStart().slice(0, 1);
        if (start === "{" || start === "[") {
            let json;
            try {
                json = JSON.parse(text);
            } catch {
                throw new ImportError("This file looks damaged, so it couldn't be read.");
            }
            return parseArc(json);
        }
        return parseBookmarksHtml(text);
    }

    globalThis.AxisImport = {
        ImportError,
        parseArc,
        parseBookmarksHtml,
        readChromeBookmarks,
        readChromeTabs,
        readFile,
        splitGroup,
        hostOf
    };
})();
