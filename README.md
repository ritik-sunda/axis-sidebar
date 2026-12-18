<p align="center">
  <img src="extension/icons/icon128.png" width="96" alt="Axis Sidebar icon">
</p>

<h1 align="center">Axis Sidebar</h1>

<p align="center">
  An Arc-style vertical sidebar for Chrome: spaces, pinned sites and folders, Favorites, Peek, a command palette and themes.<br>
  <a href="https://chromewebstore.google.com/detail/axis-sidebar/lobiepodbinjjdehjidnnbnmeimpppln"><b>Get it on the Chrome Web Store</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/sidebar.jpg" width="820" alt="The Axis sidebar open over a mail app">
</p>

Axis gives Chrome the sidebar people loved in Arc. Point at the left edge of any page and your sidebar slides in; move away and it hides again. It works best with Chrome in full-screen mode.

**Coming from Arc?** Arc stops working on 22 December 2026. Axis can import your Arc spaces (with their colours and emoji), pinned tabs, folders and Favorites. See [Coming from Arc](#coming-from-arc).

## Features

| | |
|---|---|
| **Spaces**: split your browsing into Work, Personal, Study and more. Swipe with two fingers, click the dots or use the keyboard to switch. Each space keeps its own tabs, pins and colours. | <img src="docs/screenshots/spaces.jpg" width="420" alt="Switching to the Study space"> |
| **Peek**: point at a link and press Enter, press and hold it, or right-click and choose *Open in Peek*. The page opens in a panel over the one you're on. Press Esc to close it or click *Open as tab* to keep it. | <img src="docs/screenshots/peek.jpg" width="420" alt="An article open in a Peek"> |
| **Command palette**: press Alt+T (Control+T on a Mac) to jump to any open tab, pin, Favorite, bookmark or page from your history, search with your own search engine, or ask ChatGPT. | <img src="docs/screenshots/command-palette.jpg" width="420" alt="The command palette"> |
| **Themes**: drag the glows to place them, click a colour dot again for any colour and glow size, or use an image or video and choose exactly which part shows. | <img src="docs/screenshots/themes.jpg" width="420" alt="The theme board with draggable glows"> |
| **New tab page**: a clean page with the time, your current space and a search bar. It can match each space's sidebar or have its own theme for every space. | <img src="docs/screenshots/new-tab.jpg" width="420" alt="The Axis new tab page and its theme panel"> |
| **Media controls**: whatever is playing shows at the bottom of the sidebar. Pause, play or mute it without leaving the page, or click it to jump to the tab. | <img src="docs/screenshots/media-controls.jpg" width="420" alt="Media controls in the sidebar"> |
| **Keyboard shortcuts**: change any of them in Manage Spaces › Shortcuts, and choose how links open in Peek. | <img src="docs/screenshots/shortcuts.jpg" width="420" alt="The keyboard shortcuts page"> |

Also: **Favorites** that stay the same in every space, **pinned folders** you can open and close, and **backup and restore** of everything to one file.

## Coming from Arc

<img src="docs/screenshots/import-from-arc.jpg" width="820" alt="Importing an Arc sidebar file">

1. Open a new tab and click **Coming from Arc?**, or choose **Import & Backup…** from the ⋯ menu in the sidebar.
2. Choose **Arc**, then pick Arc's sidebar file. On a Mac it's `~/Library/Application Support/Arc/StorableSidebar.json`; the import page shows the Windows location too.
3. Axis shows everything it found before adding anything. Pick where each space goes, click **Import**, and undo it straight after if you change your mind.

**Different Arc profiles?** Each Arc profile kept its own logins, but every Axis space shares the logins of the Chrome profile it runs in. If your spaces came from different Arc profiles, the preview warns you, lists each site pinned under more than one by name and where it's pinned, and lets you import one profile's spaces at a time. To keep accounts apart, add Axis to a separate Chrome profile for each Arc profile and import that profile's spaces there.

Arc won't open after 22 December 2026, so run the import, or keep a copy of `StorableSidebar.json`, before then. Axis can also import bookmark files from Safari, Firefox, Zen, Edge, Brave, Dia and others, your Chrome bookmarks, and the tabs you have open in Chrome.

## Keyboard shortcuts

| Action | Windows and Linux | Mac |
|---|---|---|
| Show or hide the sidebar | Alt+S | Control+S |
| Open the command palette | Alt+T | Control+T |
| Next space | Alt+Shift+→ | Control+Shift+→ |
| Previous space | Alt+Shift+← | Control+Shift+← |
| Open the link under the pointer in a Peek | Enter | Return |

Change them in **Manage Spaces › Shortcuts** (⋯ menu › *Keyboard Shortcuts…*) or at `chrome://extensions/shortcuts`.

## Privacy

Axis has no account, no analytics and no remote code. Your spaces, pins, folders, Favorites, themes and settings are stored on your device. Files you import or restore are read on your computer and never uploaded, and backups are saved only where you choose.

Axis only connects to the internet in these cases:

- **Site icons for pins and Favorites**: when a pin has no icon yet, Axis asks that site for its icon, without cookies or a referrer.
- **Search suggestions**: only if you turn on Google suggestions at the bottom of the command palette (they're off by default). What you type is then sent to Google's suggestion service.
- **Ask ChatGPT**: only when you choose it, Axis opens chatgpt.com with your question.
- **Removing Axis**: Chrome opens a short, optional feedback form (Google Forms) with the Axis version filled in.

### Why Axis asks for each permission

| Permission | Used for |
|---|---|
| `tabs` | Showing your tabs in the sidebar and switching between them |
| `storage`, `unlimitedStorage` | Saving spaces, pins and themes on your device; image and video themes can be large |
| `sidePanel` | Opening Axis in Chrome's side panel from the toolbar button |
| `favicon` | Showing site icons that Chrome already has |
| `history`, `bookmarks` | Searching them in the command palette, and importing Chrome bookmarks |
| `search` | Searching with the search engine you chose in Chrome |
| `scripting` | Adding Axis to tabs that are already open when it's installed or updated, without reloading them |
| `contextMenus` | *Open in Peek* when you right-click a link |
| `declarativeNetRequestWithHostAccess`, `webNavigation` | Letting a site appear inside a Peek: Axis removes the site's `X-Frame-Options` header for that one tab while the Peek is open. It never removes `Content-Security-Policy`; sites that use it to refuse framing show a message with *Open as tab* instead |
| Access to all sites | Showing the sidebar and Peek on every page |

## Install from source

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.

Axis needs Chrome 116 or later. It's plain HTML, CSS and JavaScript (Manifest V3) with no build step.

To make the zip for the Chrome Web Store, run `scripts/package.sh`. It writes `dist/Axis-sidebar-<version>.zip` from the `extension` folder.

## Project layout

```
extension/
  manifest.json
  background.js          service worker: tabs, spaces, commands, Peek, import helpers
  content.js, .css       the sidebar, Peek, command palette and panels injected into pages
  shortcuts.js           Axis's own keyboard shortcuts
  frame-gate.js          only lets Axis's pages run inside Axis
  sidebar.*              the sidebar
  command-bar.*          the command palette
  peek.*                 the Peek panel
  theme-editor.*         the theme board
  media-store.js         image and video themes, glows, new tab themes
  media-cropper.*        choosing which part of an image or video shows
  newtab.*               the Axis new tab page
  manage.*               Manage Spaces and Shortcuts
  import.*, import-sources.js, backup.js   Import & Backup
  pin-folders.js, dialogs.js
docs/screenshots/        images for this README
scripts/package.sh       builds the store zip
```

## Feedback

Found a bug or have an idea? [Open an issue](../../issues). Please include your browser and its version.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

Copyright © 2026 Ritsun

Axis Sidebar is free software under the [GNU General Public License v3.0](LICENSE). You can use, study, change and share it. If you distribute a changed version, it must stay open source under the same licence.
