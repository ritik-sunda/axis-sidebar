// =========================================================
// AXIS IMPORT PAGE
// ---------------------------------------------------------
// Reads a plan from import-sources.js, lets you choose where each part goes,
// then writes it into the same storage the sidebar uses (localStorage of the
// extension). Every open sidebar redraws by itself through "storage" events.
// =========================================================
(function () {
    "use strict";

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

    // ---------------------------------------------------------
    // Axis data
    // ---------------------------------------------------------
    function readArray(key) {
        try {
            const value = JSON.parse(localStorage.getItem(key));
            return Array.isArray(value) ? value : [];
        } catch {
            return [];
        }
    }

    const getSpaces = () => readArray("spaces");
    const getPins = () => readArray("pins");
    const getFavorites = () => readArray("favorites");

    function activeSpaceId(spaces) {
        const id = localStorage.getItem("activeSpaceId");
        if (spaces.some(s => String(s.id) === String(id))) return String(id);
        return spaces[0] ? String(spaces[0].id) : null;
    }

    // Same "exact" key the sidebar uses to match tabs to pins
    function urlKey(raw) {
        try {
            const u = new URL(raw);
            const path = u.pathname.replace(/\/+$/, "") || "/";
            return u.origin + path + u.search;
        } catch {
            return String(raw || "");
        }
    }

    // An untouched "Space 1" from a fresh install: worth reusing, not keeping empty
    function isPlaceholder(space, pins) {
        return /^Space \d+$/.test(String(space.name || "")) &&
            !pins.some(p => String(p.spaceId) === String(space.id)) &&
            !space.themeConfig?.media?.enabled;
    }

    function setIcon(img, url) {
        img.alt = "";
        img.loading = "lazy";
        // Chrome's saved icons only: an outside icon service would be told every address in the file
        img.src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
    }

    // Same tidy-up the sidebar applies when you pin a tab yourself
    function cleanPinnedTitle(rawTitle, rawUrl = "") {
        if (!rawTitle || !rawTitle.trim()) {
            try {
                const brand = new URL(rawUrl).hostname.replace(/^www\./, "").split(".")[0];
                return brand.charAt(0).toUpperCase() + brand.slice(1);
            } catch {
                return "Pinned Tab";
            }
        }
        let t = rawTitle.trim()
            .replace(/\s*-\s*Google Search$/i, "")
            .replace(/^(Official Website|Welcome to|Home of)\s*[-|–—:]*\s*/i, "");
        const parts = t.split(/(?:\s+[\-\|–—•·/»«]\s+)|(?:\s*:\s+)/).map(p => p.trim()).filter(Boolean);
        if (parts.length > 1) {
            const first = parts[0];
            const last = parts[parts.length - 1];
            if (first.length >= 2 && first.length <= 26) t = first;
            else if (last.length >= 2 && last.length <= 20 && !/^(home|login|official|download|watch|page)/i.test(last)) t = last;
            else t = first;
        }
        t = t.replace(/\s+(Official Site|Website|Online|Free Download)$/i, "").trim();
        if (t.length > 26) {
            const cut = t.slice(0, 24).trim();
            const space = cut.lastIndexOf(" ");
            t = (space > 10 ? cut.slice(0, space) : cut) + "...";
        }
        return t;
    }

    // ---------------------------------------------------------
    // Colours
    // ---------------------------------------------------------
    const PRESET_ACCENTS = {
        "default": ["#1e1e2e", "#a78bfa"],
        "ocean": ["#102238", "#1686a3"],
        "sunset": ["#271428", "#f43f5e"],
        "Forest Mint": ["#2a3a2d", "#86c99d"],
        "Cyber Neon": ["#1a1a2e", "#a78bfa"]
    };

    // New spaces that bring no colours of their own still get told apart
    const FALLBACK_THEMES = [
        ["#101a14", "#1f8a55"],
        ["#0f1724", "#2f6fdb"],
        ["#1d1020", "#a43fb0"],
        ["#1f1408", "#d0802a"],
        ["#0d1d1f", "#1fa3a3"],
        ["#1f0d10", "#d04252"]
    ];

    const toHex = rgb => "#" + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

    function fromHex(hex) {
        let h = String(hex || "").replace(/^#/, "");
        if (h.length === 3) h = h.split("").map(c => c + c).join("");
        if (!/^[0-9a-f]{6}$/i.test(h)) return null;
        return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    }

    function luminance(hex) {
        const rgb = fromHex(hex);
        if (!rgb) return null;
        return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
    }

    function themeConfigFrom(hexes) {
        const spots = [[30, 30], [70, 30], [50, 70]];
        return {
            theme: "custom",
            font: "default",
            colors: hexes.slice(),
            customColors: hexes.slice(),
            nodes: hexes.map((color, i) => ({ x: spots[i][0], y: spots[i][1], color }))
        };
    }

    // Arc tints its sidebar with the space colours over a light or dark window
    // (following the system). Do the same so the space looks the way it did.
    function themeFromArc(colors, intensity) {
        if (!colors?.length) return null;
        const dark = matchMedia("(prefers-color-scheme: dark)").matches;
        const neutral = dark ? [20, 20, 22] : [248, 248, 248];
        const fade = intensity == null ? 0.3 : Math.min(0.8, Math.max(0, 1 - intensity) * 0.8);
        const list = colors.slice(0, 3).map(c => mix(c, neutral, fade));
        if (list.length === 1) list.push(mix(list[0], dark ? [255, 255, 255] : [0, 0, 0], 0.22));
        return themeConfigFrom(list.map(toHex));
    }

    function applyPageAccent() {
        const spaces = getSpaces();
        const space = spaces.find(s => String(s.id) === activeSpaceId(spaces));
        const config = space?.themeConfig || {};
        let base;
        let accent;
        if (config.theme === "custom") {
            const colors = config.customColors || config.colors || [];
            base = colors[0];
            accent = colors[1] || colors[0];
        } else {
            [base, accent] = PRESET_ACCENTS[config.theme] || PRESET_ACCENTS.default;
        }
        if (luminance(accent) === null) accent = "#1f8a55";
        if (luminance(base) === null) base = accent;
        const root = document.documentElement.style;
        root.setProperty("--glow-1", accent);
        root.setProperty("--glow-2", base);
        // A near-black or near-white accent would vanish into the page
        const lum = luminance(accent);
        const usable = lum > 0.08 && lum < 0.85 ? accent : "#1f8a55";
        root.setProperty("--accent", usable);
        root.setProperty("--accent-text", luminance(usable) > 0.6 ? "#18181b" : "#ffffff");
    }

    // ---------------------------------------------------------
    // Steps
    // ---------------------------------------------------------
    const state = {
        plan: null,
        groups: [],
        choices: new Map(), // group id -> { target, title, unchecked: Set }
        open: new Set(),
        history: ["step-source"],
        lastUndo: null
    };

    function showStep(id, { push = true } = {}) {
        $$(".imp-step").forEach(s => (s.hidden = s.id !== id));
        if (push && state.history[state.history.length - 1] !== id) state.history.push(id);
        $$(".imp-error").forEach(e => (e.hidden = true));
        window.scrollTo(0, 0);
        const heading = $(`#${id} h1`);
        if (heading) {
            heading.tabIndex = -1;
            heading.focus({ preventScroll: true });
        }
    }

    function goBack() {
        state.history.pop();
        showStep(state.history[state.history.length - 1] || "step-source", { push: false });
    }

    function showError(stepId, message) {
        const box = $(`#${stepId} [data-error]`);
        if (!box) return;
        box.textContent = message;
        box.hidden = false;
    }

    async function loadPlan(read, stepId) {
        const drop = stepId ? $(`#${stepId} [data-drop]`) : null;
        drop?.classList.add("busy");
        try {
            const plan = await read();
            startPreview(plan);
        } catch (err) {
            const message = err instanceof AxisImport.ImportError
                ? err.message
                : "Something went wrong reading that. " + (err?.message || "");
            if (stepId) showError(stepId, message);
            else alertInSource(message);
            console.error("[Axis import]", err);
        } finally {
            drop?.classList.remove("busy");
        }
    }

    function alertInSource(message) {
        let box = $("#step-source [data-error]");
        if (!box) {
            box = document.createElement("p");
            box.className = "imp-error";
            box.setAttribute("data-error", "");
            box.setAttribute("role", "alert");
            $("#step-source").appendChild(box);
        }
        box.textContent = message;
        box.hidden = false;
    }

    // ---------------------------------------------------------
    // Preview
    // ---------------------------------------------------------
    function normName(name) {
        return String(name || "")
            .replace(/\p{Extended_Pictographic}|️|‍/gu, "")
            .trim()
            .toLowerCase();
    }

    function startPreview(plan) {
        state.plan = plan;
        state.groups = plan.groups.slice();
        state.choices = new Map();
        state.open = new Set();

        const spaces = getSpaces();
        const pins = getPins();
        const active = activeSpaceId(spaces);
        const placeholder = spaces.find(s => isPlaceholder(s, pins));
        let placeholderTaken = false;
        const used = new Set();

        for (const group of state.groups) {
            let target = "skip";
            if (group.defaultTarget === "favorites") target = "favorites";
            else if (group.defaultTarget === "active") target = active ? "space:" + active : "new";
            else if (group.defaultTarget === "new") {
                const same = spaces.find(s => !used.has(String(s.id)) && normName(s.name) === normName(group.title));
                if (same) {
                    target = "space:" + same.id;
                    used.add(String(same.id));
                } else if (placeholder && !placeholderTaken && group.kind === "space") {
                    target = "space:" + placeholder.id;
                    placeholderTaken = true;
                } else {
                    target = "new";
                }
            }
            state.choices.set(group.id, { target, title: group.title, unchecked: new Set() });
        }

        const isArc = plan.source === "arc";
        const hasColours = state.groups.some(g => g.colors?.length);
        const hasEmoji = state.groups.some(g => g.emoji);
        $("#opt-colours-row").hidden = !(isArc && hasColours);
        $("#opt-emoji-row").hidden = !(isArc && hasEmoji);
        $("#preview-options").hidden = $("#opt-colours-row").hidden && $("#opt-emoji-row").hidden;

        $("#preview-title").textContent = `Import from ${plan.label}`;
        const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
        const spaceGroups = state.groups.filter(g => g.kind === "space");
        const favFound = state.groups.filter(g => g.kind === "favorites").reduce((n, g) => n + g.items.length, 0);
        let found;
        let how;
        if (plan.source === "arc") {
            const pinned = spaceGroups.reduce((n, g) => n + g.items.length, 0);
            found = `${plural(spaceGroups.length, "space")} with ${plural(pinned, "pinned tab")}`;
            if (favFound) found += `, and ${plural(favFound, "Favorite")}`;
            how = "Pick where each space goes. Arc folders become pinned folders; a folder inside a folder is merged into the one above it.";
        } else {
            const pages = state.groups.reduce((n, g) => n + g.items.length, 0);
            const word = plan.source === "chrome-tabs" ? "tab" : "bookmark";
            found = `${plural(pages, word)} in ${plural(state.groups.length, "group")}`;
            how = "Pick which ones to bring in and where they go.";
        }
        $("#preview-summary").textContent = `Found ${found}. ${how}`;

        const notes = $("#preview-notes");
        notes.innerHTML = "";
        plan.notes.forEach(text => {
            const li = document.createElement("li");
            li.textContent = text;
            notes.appendChild(li);
        });

        setUpProfileCallout();
        renderGroups();
        showStep("step-preview");
    }

    function siteOf(url) {
        try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
    }

    // host -> Map(profile -> space titles) it would be imported into, counting only
    // spaces and tabs still being imported; only hosts under two or more profiles
    function mixedSitesNow() {
        const byHost = new Map();
        state.groups.forEach(g => {
            if (g.kind !== "space" || !g.profile) return;
            const choice = state.choices.get(g.id);
            if (!choice || choice.target === "skip") return;
            g.items.forEach(it => {
                if (choice.unchecked.has(it.id)) return;
                const host = siteOf(it.url);
                if (!host) return;
                if (!byHost.has(host)) byHost.set(host, new Map());
                const places = byHost.get(host);
                if (!places.has(g.profile)) places.set(g.profile, new Set());
                places.get(g.profile).add(g.title);
            });
        });
        return new Map([...byHost].filter(([, places]) => places.size > 1));
    }

    // Arc profiles had separate logins; Axis spaces all share this Chrome
    // profile's. Say so before importing, and offer one profile at a time.
    function setUpProfileCallout() {
        const callout = $("#profile-callout");
        const seg = $("#profile-filter");
        seg.innerHTML = "";
        const spaceGroups = state.groups.filter(g => g.kind === "space" && g.profile);
        const profiles = [...new Set(spaceGroups.map(g => g.profile))];
        callout.hidden = profiles.length < 2;
        if (callout.hidden) return;

        // Sites pinned under more than one profile are the ones that would mix accounts:
        // lead with them, by name, and say where each one is pinned
        const where = new Map(); // host -> { item, places: Map(profile -> [space titles]) }
        spaceGroups.forEach(g => g.items.forEach(it => {
            const host = siteOf(it.url);
            if (!host) return;
            if (!where.has(host)) where.set(host, { item: it, places: new Map() });
            const places = where.get(host).places;
            if (!places.has(g.profile)) places.set(g.profile, []);
            if (!places.get(g.profile).includes(g.title)) places.get(g.profile).push(g.title);
        }));
        const shared = [...where].filter(([, w]) => w.places.size > 1);
        const list = $("#profile-shared");
        list.innerHTML = "";
        list.hidden = !shared.length;
        if (shared.length) {
            $("#profile-title").textContent = shared.length === 1
                ? "This site is pinned in more than one Arc profile"
                : `These ${shared.length} sites are pinned in more than one Arc profile`;
            $("#profile-why").textContent = "Each Arc profile kept its own logins. In Chrome, every Axis space shares the logins of the Chrome profile you're using now, so these open signed in to the same account in every space.";
            shared.slice(0, 4).forEach(([host, w]) => {
                const li = document.createElement("li");
                const img = document.createElement("img");
                setIcon(img, w.item.url);
                const text = document.createElement("div");
                const name = document.createElement("b");
                name.textContent = w.item.title || host;
                const sub = document.createElement("span");
                const spots = [...w.places].flatMap(([profile, titles]) => titles.map(t => `${t} (${profile})`));
                sub.textContent = `${host} · in ${spots.join(" and ")}`;
                text.append(name, sub);
                li.append(img, text);
                list.appendChild(li);
            });
            if (shared.length > 4) {
                const li = document.createElement("li");
                li.className = "imp-shared-more";
                li.textContent = `and ${shared.length - 4} more, marked below`;
                list.appendChild(li);
            }
        } else {
            $("#profile-title").textContent = "These spaces came from different Arc profiles";
            $("#profile-why").textContent = "Each Arc profile kept its own logins. In Chrome, every Axis space shares the logins of the Chrome profile you're using now, so a site pinned in two spaces opens signed in to the same account.";
        }

        const initial = new Map(spaceGroups.map(g => [g.id, state.choices.get(g.id).target]));
        const pick = value => {
            spaceGroups.forEach(g => {
                const choice = state.choices.get(g.id);
                choice.target = value === "" || g.profile === value
                    ? (choice.target === "skip" ? initial.get(g.id) : choice.target)
                    : "skip";
            });
            seg.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.profile === value)));
            renderGroups();
        };
        [["", "All profiles"], ...profiles.map(p => [p, p])].forEach(([value, label]) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "imp-seg-btn";
            b.dataset.profile = value;
            b.textContent = label;
            b.setAttribute("aria-pressed", String(value === ""));
            b.addEventListener("click", () => pick(value));
            seg.appendChild(b);
        });
    }

    function targetOptions(spaces, pins) {
        const opts = [
            { value: "new", label: "New space" },
            { value: "favorites", label: "Favorites (every space)" }
        ];
        const existing = spaces.map(s => ({
            value: "space:" + s.id,
            label: isPlaceholder(s, pins) ? `Use empty “${s.name}”` : `Add to “${s.name}”`
        }));
        return { opts, existing };
    }

    // Duplicates are counted against wherever the group is going
    function dupeKeysFor(target, spaces, pins, favorites) {
        if (target === "favorites") return new Set(favorites.map(f => urlKey(f.url)));
        if (target.startsWith("space:")) {
            const id = target.slice(6);
            return new Set(pins.filter(p => String(p.spaceId) === id).map(p => urlKey(p.url)));
        }
        return new Set();
    }

    const ICONS = {
        favorites: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
        folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
        tabs: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v4"/><path d="M8 3h8l-1 6 3 3v2H6v-2l3-3z"/></svg>',
        chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>'
    };

    function swatchFor(group) {
        const el = document.createElement("span");
        el.className = "grp-swatch";
        const useColours = $("#opt-colours").checked;
        if (group.colors?.length && useColours) {
            const hexes = group.colors.map(toHex);
            el.style.background = hexes.length > 1 ? `linear-gradient(135deg, ${hexes.join(", ")})` : hexes[0];
        }
        if (group.emoji && $("#opt-emoji").checked) {
            el.textContent = group.emoji;
        } else if (group.kind === "favorites") {
            el.innerHTML = ICONS.favorites;
        } else if (group.kind === "tabs") {
            el.innerHTML = ICONS.tabs;
        } else if (!(group.colors?.length && useColours)) {
            el.innerHTML = ICONS.folder;
        }
        return el;
    }

    function renderGroups() {
        const box = $("#groups");
        box.innerHTML = "";
        const spaces = getSpaces();
        const pins = getPins();
        const favorites = getFavorites();
        const { opts, existing } = targetOptions(spaces, pins);

        for (const group of state.groups) {
            const choice = state.choices.get(group.id);
            const card = document.createElement("div");
            card.className = "grp";
            card.dataset.groupId = group.id;
            card.classList.toggle("is-skipped", choice.target === "skip");
            card.classList.toggle("open", state.open.has(group.id));

            // ---- header
            const head = document.createElement("div");
            head.className = "grp-head";
            head.appendChild(swatchFor(group));

            const main = document.createElement("div");
            main.className = "grp-head-main";
            let titleEl;
            if (choice.target === "new") {
                titleEl = document.createElement("input");
                titleEl.type = "text";
                titleEl.value = choice.title;
                titleEl.setAttribute("aria-label", "Name of the new space");
                titleEl.addEventListener("input", () => (choice.title = titleEl.value));
            } else {
                titleEl = document.createElement("span");
                titleEl.textContent = group.title;
            }
            titleEl.className = "grp-title";
            main.appendChild(titleEl);

            const dupes = dupeKeysFor(choice.target, spaces, pins, favorites);
            const picked = group.items.filter(it => !choice.unchecked.has(it.id));
            const dupeCount = picked.filter(it => dupes.has(urlKey(it.url))).length;
            const meta = document.createElement("div");
            meta.className = "grp-meta";
            const metaBits = [`${group.items.length} ${group.kind === "folder" ? "bookmark" : "tab"}${group.items.length === 1 ? "" : "s"}`];
            if (picked.length !== group.items.length) metaBits[0] = `${picked.length} of ${metaBits[0]}`;
            if (group.folders) metaBits.push(`${group.folders} folder${group.folders === 1 ? "" : "s"} inside`);
            if (group.profile) metaBits.push(`Arc profile: ${group.profile}`);
            if (dupeCount && choice.target !== "skip") metaBits.push(`${dupeCount} already in Axis`);
            meta.textContent = metaBits.join(" · ");
            const mixed = group.kind === "space" && group.profile && choice.target !== "skip" ? mixedSitesNow() : new Map();
            const isMixed = it => !choice.unchecked.has(it.id) && mixed.has(siteOf(it.url));
            const mixedItems = group.items.filter(isMixed);
            if (mixedItems.length) {
                const others = new Set();
                mixedItems.forEach(it => mixed.get(siteOf(it.url)).forEach((titles, pr) => {
                    if (pr !== group.profile) titles.forEach(t => others.add(`${t} (${pr})`));
                }));
                const warn = document.createElement("div");
                warn.className = "grp-meta-warn";
                const what = mixedItems.length === 1 ? `${mixedItems[0].title || siteOf(mixedItems[0].url)} is` : `${mixedItems.length} sites are`;
                warn.textContent = `${what} also in ${[...others].join(", ")}`;
                main.append(meta, warn);
            } else {
                main.appendChild(meta);
            }
            head.appendChild(main);

            const select = document.createElement("select");
            select.className = "grp-target";
            select.setAttribute("aria-label", `Where “${group.title}” goes`);
            opts.forEach(o => select.add(new Option(o.label, o.value)));
            if (existing.length) {
                const og = document.createElement("optgroup");
                og.label = "Existing spaces";
                existing.forEach(o => og.appendChild(new Option(o.label, o.value)));
                select.appendChild(og);
            }
            select.add(new Option("Don't import", "skip"));
            select.value = choice.target;
            if (select.value !== choice.target) {
                choice.target = "new";
                select.value = "new";
            }
            select.addEventListener("change", () => {
                choice.target = select.value;
                renderGroups();
            });
            head.appendChild(select);

            const toggle = document.createElement("button");
            toggle.type = "button";
            toggle.className = "grp-toggle";
            toggle.innerHTML = ICONS.chevron;
            toggle.setAttribute("aria-expanded", String(state.open.has(group.id)));
            toggle.setAttribute("aria-label", `Show the tabs in “${group.title}”`);
            toggle.disabled = !group.items.length;
            toggle.addEventListener("click", () => {
                if (state.open.has(group.id)) state.open.delete(group.id);
                else state.open.add(group.id);
                renderGroups();
            });
            head.appendChild(toggle);
            card.appendChild(head);

            // ---- collapsed: a strip of icons
            if (group.items.length && !state.open.has(group.id)) {
                const strip = document.createElement("div");
                strip.className = "grp-icons";
                group.items.slice(0, 12).forEach(it => {
                    const img = document.createElement("img");
                    setIcon(img, it.url);
                    img.title = it.title;
                    if (isMixed(it)) img.classList.add("is-shared");
                    strip.appendChild(img);
                });
                if (group.items.length > 12) {
                    const more = document.createElement("span");
                    more.className = "grp-more";
                    more.textContent = `+${group.items.length - 12}`;
                    strip.appendChild(more);
                }
                card.appendChild(strip);
            }

            // ---- open: every tab, with a tick box each
            if (state.open.has(group.id)) {
                const list = document.createElement("ul");
                list.className = "grp-items";
                group.items.forEach(it => {
                    const li = document.createElement("li");
                    li.className = "grp-item";
                    li.classList.toggle("is-dupe", choice.target !== "skip" && dupes.has(urlKey(it.url)));
                    li.classList.toggle("is-shared", isMixed(it));
                    const label = document.createElement("label");
                    const box = document.createElement("input");
                    box.type = "checkbox";
                    box.checked = !choice.unchecked.has(it.id);
                    box.addEventListener("change", () => {
                        if (box.checked) choice.unchecked.delete(it.id);
                        else choice.unchecked.add(it.id);
                        updateMetaAndBar(card, group);
                    });
                    const img = document.createElement("img");
                    setIcon(img, it.url);
                    const title = document.createElement("span");
                    title.className = "grp-item-title";
                    title.textContent = it.title;
                    label.append(box, img, title);
                    if (it.folder.length) {
                        const folder = document.createElement("span");
                        folder.className = "grp-item-folder";
                        folder.textContent = it.folder.join(" › ");
                        label.appendChild(folder);
                    } else {
                        const host = document.createElement("span");
                        host.className = "grp-item-host";
                        host.textContent = AxisImport.hostOf(it.url);
                        label.appendChild(host);
                    }
                    li.appendChild(label);
                    list.appendChild(li);
                });
                card.appendChild(list);
            }

            if (group.canSplit) {
                const split = document.createElement("button");
                split.type = "button";
                split.className = "grp-split";
                split.textContent = "Split into one group per folder";
                split.addEventListener("click", () => splitGroupInPlace(group));
                card.appendChild(split);
            }

            box.appendChild(card);
        }
        updateBar();
    }

    function updateMetaAndBar(card, group) {
        // Cheap path: just redraw everything, lists are short enough
        const scroll = card.querySelector(".grp-items")?.scrollTop || 0;
        renderGroups();
        const again = $(`.grp[data-group-id="${group.id}"] .grp-items`);
        if (again) again.scrollTop = scroll;
    }

    function splitGroupInPlace(group) {
        const parts = AxisImport.splitGroup(group);
        const parent = state.choices.get(group.id);
        const at = state.groups.indexOf(group);
        state.groups.splice(at, 1, ...parts);
        state.choices.delete(group.id);
        state.open.delete(group.id);
        parts.forEach(p => state.choices.set(p.id, {
            target: parent.target === "skip" ? "skip" : "new",
            title: p.title,
            unchecked: new Set()
        }));
        renderGroups();
    }

    function countPlanned() {
        const spaces = getSpaces();
        const pins = getPins();
        const favorites = getFavorites();
        let newSpaces = 0;
        let tabs = 0;
        let favs = 0;
        let skipped = 0;
        const seenBySpace = new Map();
        for (const group of state.groups) {
            const choice = state.choices.get(group.id);
            if (choice.target === "skip") continue;
            if (choice.target === "new") newSpaces++;
            const bucket = choice.target === "new" ? "new:" + group.id : choice.target;
            if (!seenBySpace.has(bucket)) seenBySpace.set(bucket, dupeKeysFor(choice.target, spaces, pins, favorites));
            const seen = seenBySpace.get(bucket);
            for (const it of group.items) {
                if (choice.unchecked.has(it.id)) continue;
                const key = urlKey(it.url);
                if (seen.has(key)) {
                    skipped++;
                    continue;
                }
                seen.add(key);
                if (choice.target === "favorites") favs++;
                else tabs++;
            }
        }
        return { newSpaces, tabs, favs, skipped };
    }

    function updateBar() {
        const c = countPlanned();
        const bits = [];
        if (c.newSpaces) bits.push(`${c.newSpaces} new space${c.newSpaces === 1 ? "" : "s"}`);
        if (c.tabs) bits.push(`${c.tabs} pinned tab${c.tabs === 1 ? "" : "s"}`);
        if (c.favs) bits.push(`${c.favs} Favorite${c.favs === 1 ? "" : "s"}`);
        if (c.skipped) bits.push(`${c.skipped} already there`);
        $("#import-info").textContent = bits.length ? bits.join(" · ") : "Nothing selected yet";
        const btn = $("#import-btn");
        btn.disabled = !(c.newSpaces || c.tabs || c.favs);
        const total = c.tabs + c.favs;
        btn.textContent = total ? `Import ${total} tab${total === 1 ? "" : "s"}` : "Import";
    }

    // ---------------------------------------------------------
    // Apply
    // ---------------------------------------------------------
    function spaceName(group, choice) {
        const base = (choice.title || group.title || "Imported").trim() || "Imported";
        if (group.emoji && $("#opt-emoji").checked && !base.startsWith(group.emoji)) return `${group.emoji} ${base}`;
        return base;
    }

    function applyImport() {
        const spaces = getSpaces();
        const pins = getPins();
        const favorites = getFavorites();
        const placeholders = new Set(spaces.filter(s => isPlaceholder(s, pins)).map(s => String(s.id)));
        const useColours = $("#opt-colours").checked;

        const folders = AxisFolders.read();
        const undo = { spaceIds: [], pinIds: [], favIds: [], folderIds: [], changed: [] };
        const result = { newSpaces: [], filled: [], pins: 0, favorites: 0, skipped: 0 };

        const stamp = Date.now();
        let counter = 0;
        const uid = prefix => `${prefix}-${stamp}-${(counter++).toString(36)}`;

        const keysBySpace = new Map();
        const keysFor = id => {
            if (!keysBySpace.has(id)) {
                keysBySpace.set(id, new Set(pins.filter(p => String(p.spaceId) === id).map(p => urlKey(p.url))));
            }
            return keysBySpace.get(id);
        };
        const favKeys = new Set(favorites.map(f => urlKey(f.url)));
        const renamed = new Set();
        // One folder per top folder name in each space (reusing one with the same name)
        const folderFor = (spaceId, path) => {
            const name = String(path[0] || "Folder").slice(0, 60);
            let folder = folders.find(f => String(f.spaceId) === String(spaceId) && f.name === name);
            if (!folder) {
                folder = { id: AxisFolders.newId(), name, spaceId: String(spaceId), collapsed: false };
                folders.push(folder);
                undo.folderIds.push(folder.id);
            }
            return folder.id;
        };
        let fallbackIndex = spaces.length;

        for (const group of state.groups) {
            const choice = state.choices.get(group.id);
            if (!choice || choice.target === "skip") continue;
            const items = group.items.filter(it => !choice.unchecked.has(it.id));
            const nameOf = it => (it.keepTitle ? it.title : cleanPinnedTitle(it.title, it.url));

            if (choice.target === "favorites") {
                for (const it of items) {
                    const key = urlKey(it.url);
                    if (favKeys.has(key)) {
                        result.skipped++;
                        continue;
                    }
                    favKeys.add(key);
                    const fav = { id: uid("fav"), name: nameOf(it), url: it.url, favIconUrl: "" };
                    favorites.push(fav);
                    undo.favIds.push(fav.id);
                    result.favorites++;
                }
                continue;
            }

            const arcTheme = useColours ? themeFromArc(group.colors, group.intensity) : null;
            let spaceId;
            if (choice.target === "new") {
                const theme = arcTheme || themeConfigFrom(FALLBACK_THEMES[fallbackIndex++ % FALLBACK_THEMES.length]);
                const space = { id: uid("space"), name: spaceName(group, choice), themeConfig: theme };
                spaces.push(space);
                undo.spaceIds.push(space.id);
                result.newSpaces.push(space.name);
                spaceId = space.id;
            } else {
                spaceId = choice.target.slice(6);
                const space = spaces.find(s => String(s.id) === spaceId);
                if (!space) continue;
                if (placeholders.has(spaceId) && !renamed.has(spaceId) && group.kind !== "tabs") {
                    // Fill the empty starter space instead of leaving it lying around
                    undo.changed.push({ id: spaceId, name: space.name, themeConfig: space.themeConfig });
                    space.name = spaceName(group, choice);
                    if (arcTheme) space.themeConfig = arcTheme;
                    renamed.add(spaceId);
                    result.newSpaces.push(space.name);
                } else if (!result.filled.includes(space.name)) {
                    result.filled.push(space.name);
                }
            }

            const keys = keysFor(String(spaceId));
            for (const it of items) {
                const key = urlKey(it.url);
                if (keys.has(key)) {
                    result.skipped++;
                    continue;
                }
                keys.add(key);
                const pin = { id: uid("pin"), name: nameOf(it), url: it.url, favIconUrl: "", spaceId };
                if (it.folder.length) pin.folderId = folderFor(spaceId, it.folder);
                pins.push(pin);
                undo.pinIds.push(pin.id);
                result.pins++;
            }
        }

        localStorage.setItem("spaces", JSON.stringify(spaces));
        localStorage.setItem("pins", JSON.stringify(pins));
        localStorage.setItem("favorites", JSON.stringify(favorites));
        if (undo.folderIds.length) AxisFolders.write(folders);
        if (!spaces.some(s => String(s.id) === localStorage.getItem("activeSpaceId")) && spaces[0]) {
            localStorage.setItem("activeSpaceId", String(spaces[0].id));
            chrome.storage.local.set({ activeSpaceId: String(spaces[0].id) }).catch(() => { });
        }
        result.folders = undo.folderIds.length;
        return { result, undo };
    }

    function undoImport(undo) {
        const spaceIds = new Set(undo.spaceIds.map(String));
        const pinIds = new Set(undo.pinIds.map(String));
        const favIds = new Set(undo.favIds.map(String));
        const spaces = getSpaces().filter(s => !spaceIds.has(String(s.id)));
        undo.changed.forEach(c => {
            const space = spaces.find(s => String(s.id) === c.id);
            if (space) {
                space.name = c.name;
                space.themeConfig = c.themeConfig;
            }
        });
        localStorage.setItem("spaces", JSON.stringify(spaces));
        localStorage.setItem("pins", JSON.stringify(getPins().filter(p => !pinIds.has(String(p.id)))));
        localStorage.setItem("favorites", JSON.stringify(getFavorites().filter(f => !favIds.has(String(f.id)))));
        const folderIds = new Set((undo.folderIds || []).map(String));
        if (folderIds.size) AxisFolders.write(AxisFolders.read().filter(f => !folderIds.has(String(f.id))));
        if (!spaces.some(s => String(s.id) === localStorage.getItem("activeSpaceId")) && spaces[0]) {
            localStorage.setItem("activeSpaceId", String(spaces[0].id));
            chrome.storage.local.set({ activeSpaceId: String(spaces[0].id) }).catch(() => { });
        }
        const links = [...pinIds, ...favIds].map(id => "pinTab:" + id);
        if (links.length) chrome.storage.session.remove(links).catch(() => { });
    }

    function showDone({ result, undo }) {
        state.lastUndo = undo;
        state.undoKind = "import";
        applyPageAccent();
        const total = result.pins + result.favorites;
        $("#done-title").textContent = total
            ? `Imported ${total} tab${total === 1 ? "" : "s"}`
            : "Spaces created";
        const list = $("#done-list");
        list.innerHTML = "";
        const add = text => {
            const li = document.createElement("li");
            li.textContent = text;
            list.appendChild(li);
        };
        if (result.newSpaces.length) {
            add(`${result.newSpaces.length} space${result.newSpaces.length === 1 ? "" : "s"}: ${result.newSpaces.join(", ")}`);
        }
        if (result.filled.length) add(`Added to ${result.filled.join(", ")}`);
        if (result.pins) {
            add(`${result.pins} pinned tab${result.pins === 1 ? "" : "s"}${result.folders ? `, with ${result.folders} folder${result.folders === 1 ? "" : "s"}` : ""}`);
        }
        if (result.favorites) add(`${result.favorites} Favorite${result.favorites === 1 ? "" : "s"}`);
        if (result.skipped) add(`${result.skipped} skipped because ${result.skipped === 1 ? "it was" : "they were"} already in Axis`);
        $("#undo-btn").disabled = false;
        $("#undo-btn").textContent = "Undo import";
        state.history = ["step-source"];
        showStep("step-done", { push: false });
    }

    // ---------------------------------------------------------
    // Backup and restore
    // ---------------------------------------------------------
    function formatBytes(n) {
        if (!n) return "0 MB";
        if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
        return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
    }

    function fillCounts(list, summary) {
        const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
        list.innerHTML = "";
        [
            plural(summary.spaces, "space"),
            plural(summary.pins, "pinned tab"),
            summary.folders ? plural(summary.folders, "folder") : null,
            plural(summary.favorites, "Favorite"),
            summary.media ? `${plural(summary.media, "image or video theme")} (${formatBytes(summary.mediaBytes)})` : null
        ].filter(Boolean).forEach(text => {
            const li = document.createElement("li");
            li.textContent = text;
            list.appendChild(li);
        });
    }

    async function openBackupStep() {
        showStep("step-backup");
        $("#backup-done").hidden = true;
        const summary = await AxisBackup.currentSummary();
        fillCounts($("#backup-counts"), { ...summary, media: 0 });
        const box = $("#backup-media");
        $("#backup-media-row").hidden = !summary.media;
        box.checked = summary.media > 0 && summary.mediaBytes <= 60 * 1024 * 1024;
        $("#backup-media-size").textContent = summary.media
            ? `(${summary.media} file${summary.media === 1 ? "" : "s"}, ${formatBytes(summary.mediaBytes)})`
            : "";
    }

    async function saveBackup() {
        const btn = $("#backup-save-btn");
        btn.disabled = true;
        btn.textContent = "Preparing...";
        try {
            const { blob } = await AxisBackup.createBackup({ includeMedia: $("#backup-media").checked });
            const name = `Axis-backup-${new Date().toISOString().slice(0, 10)}.axisbackup`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
            const done = $("#backup-done");
            done.textContent = `Saved as ${name} (${formatBytes(blob.size)}) in your downloads. Keep it somewhere safe, like a cloud drive.`;
            done.hidden = false;
        } catch (err) {
            console.error("[Axis backup]", err);
            const done = $("#backup-done");
            done.textContent = "Couldn't make the backup: " + (err?.message || err);
            done.hidden = false;
        } finally {
            btn.disabled = false;
            btn.textContent = "Download backup";
        }
    }

    let pendingRestore = null;

    async function openRestorePreview(file) {
        $("#restore-preview").hidden = true;
        $$("#step-restore [data-error]").forEach(e => (e.hidden = true));
        try {
            pendingRestore = await AxisBackup.readBackup(file);
        } catch (err) {
            pendingRestore = null;
            const message = err instanceof AxisBackup.BackupError ? err.message : "This backup couldn't be read.";
            showError("step-restore", message);
            return;
        }
        const created = new Date(pendingRestore.meta.created);
        const when = isNaN(created) ? "an unknown date" : created.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
        $("#restore-from").textContent = `Backup from ${when}${pendingRestore.meta.version ? ` (Axis ${pendingRestore.meta.version})` : ""}`;
        fillCounts($("#restore-counts"), pendingRestore.summary);
        $("#restore-preview").hidden = false;
    }

    async function runRestore() {
        if (!pendingRestore) return;
        const btn = $("#restore-btn");
        btn.disabled = true;
        btn.textContent = "Restoring...";
        try {
            const undo = await AxisBackup.restore(pendingRestore);
            const summary = pendingRestore.summary;
            pendingRestore = null;
            state.lastUndo = undo;
            state.undoKind = "restore";
            applyPageAccent();
            $("#done-title").textContent = "Backup restored";
            const list = $("#done-list");
            fillCounts(list, summary);
            $("#undo-btn").disabled = false;
            $("#undo-btn").textContent = "Undo restore";
            state.history = ["step-source"];
            showStep("step-done", { push: false });
        } catch (err) {
            console.error("[Axis restore]", err);
            showError("step-restore", "Couldn't restore: " + (err?.message || err));
        } finally {
            btn.disabled = false;
            btn.textContent = "Restore";
        }
    }

    // ---------------------------------------------------------
    // Wiring
    // ---------------------------------------------------------
    function platform() {
        const p = (navigator.userAgentData?.platform || navigator.platform || "").toLowerCase();
        return p.startsWith("win") ? "win" : "mac";
    }

    function setArcHowto(os) {
        $("#arc-howto-mac").hidden = os !== "mac";
        $("#arc-howto-win").hidden = os !== "win";
        $("#arc-other-os").textContent = os === "mac" ? "Show the steps for Windows" : "Show the steps for Mac";
        $("#arc-other-os").dataset.os = os;
    }

    async function handlePickedFile(file, stepId) {
        if (await AxisBackup.isBackup(file)) {
            if (stepId !== "step-restore") showStep("step-restore");
            return openRestorePreview(file);
        }
        if (stepId === "step-restore") {
            return showError("step-restore", "This isn't an Axis backup file. To bring in tabs from another browser, go back and pick Arc or Another browser.");
        }
        return loadPlan(() => AxisImport.readFile(file), stepId);
    }

    function wireDropZone(zone, stepId) {
        const input = zone.querySelector("[data-file-input]");
        input.addEventListener("change", () => {
            const file = input.files?.[0];
            input.value = "";
            if (file) handlePickedFile(file, stepId);
        });
        zone.addEventListener("dragover", e => {
            e.preventDefault();
            zone.classList.add("over");
        });
        zone.addEventListener("dragleave", () => zone.classList.remove("over"));
        zone.addEventListener("drop", e => {
            e.preventDefault();
            zone.classList.remove("over");
            const file = e.dataTransfer?.files?.[0];
            if (file) handlePickedFile(file, stepId);
        });
    }

    function init() {
        applyPageAccent();
        window.addEventListener("storage", e => {
            if (e.key === "spaces" || e.key === "activeSpaceId") applyPageAccent();
        });

        $$(".imp-source").forEach(btn => {
            btn.addEventListener("click", () => {
                const source = btn.dataset.source;
                if (source === "arc") showStep("step-arc");
                else if (source === "file") showStep("step-file");
                else if (source === "chrome-bookmarks") loadPlan(AxisImport.readChromeBookmarks);
                else if (source === "chrome-tabs") loadPlan(AxisImport.readChromeTabs);
                else if (source === "backup-save") openBackupStep();
                else if (source === "backup-restore") {
                    $("#restore-preview").hidden = true;
                    showStep("step-restore");
                }
            });
        });
        $$("[data-back]").forEach(btn => btn.addEventListener("click", goBack));

        setArcHowto(platform());
        $("#arc-other-os").addEventListener("click", e => setArcHowto(e.currentTarget.dataset.os === "mac" ? "win" : "mac"));

        $$("[data-copy]").forEach(btn => {
            btn.addEventListener("click", async () => {
                const text = document.getElementById(btn.dataset.copy)?.textContent || "";
                try {
                    await navigator.clipboard.writeText(text);
                    btn.textContent = "Copied";
                } catch {
                    getSelection().selectAllChildren(document.getElementById(btn.dataset.copy));
                    btn.textContent = "Press Ctrl/⌘ C";
                }
                setTimeout(() => (btn.textContent = "Copy"), 1800);
            });
        });

        wireDropZone($("#step-arc [data-drop]"), "step-arc");
        wireDropZone($("#step-file [data-drop]"), "step-file");
        wireDropZone($("#step-restore [data-drop]"), "step-restore");
        $("#backup-save-btn").addEventListener("click", saveBackup);
        $("#restore-btn").addEventListener("click", runRestore);
        // A file dropped anywhere else on the page would otherwise open in the tab
        window.addEventListener("dragover", e => e.preventDefault());
        window.addEventListener("drop", e => e.preventDefault());

        $("#opt-colours").addEventListener("change", renderGroups);
        $("#opt-emoji").addEventListener("change", renderGroups);

        $("#import-btn").addEventListener("click", () => {
            const btn = $("#import-btn");
            btn.disabled = true;
            try {
                showDone(applyImport());
            } catch (err) {
                console.error("[Axis import]", err);
                $("#import-info").textContent = "Couldn't save: " + (err?.message || err);
                btn.disabled = false;
            }
        });

        $("#undo-btn").addEventListener("click", async () => {
            if (!state.lastUndo) return;
            const undo = state.lastUndo;
            state.lastUndo = null;
            $("#undo-btn").disabled = true;
            if (state.undoKind === "restore") {
                await AxisBackup.undoRestore(undo);
                $("#undo-btn").textContent = "Restore undone";
                $("#done-title").textContent = "Axis is back how it was";
            } else {
                undoImport(undo);
                $("#undo-btn").textContent = "Import undone";
                $("#done-title").textContent = "Nothing was imported";
            }
            applyPageAccent();
            $("#done-list").innerHTML = "";
        });
        $("#more-btn").addEventListener("click", () => {
            state.history = ["step-source"];
            showStep("step-source", { push: false });
        });
        $("#close-btn").addEventListener("click", async () => {
            try {
                const tab = await chrome.tabs.getCurrent();
                if (tab?.id) return chrome.tabs.remove(tab.id);
            } catch { }
            window.close();
        });

        // Opened straight to a source, e.g. import.html#arc
        const start = location.hash.slice(1);
        if (start === "arc") showStep("step-arc");
        else if (start === "file") showStep("step-file");
        else if (start === "backup") requestAnimationFrame(() => $("#backup").scrollIntoView({ block: "start" }));
        window.addEventListener("hashchange", () => {
            if (location.hash !== "#backup") return;
            state.history = ["step-source"];
            showStep("step-source", { push: false });
            $("#backup").scrollIntoView({ block: "start" });
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
})();
