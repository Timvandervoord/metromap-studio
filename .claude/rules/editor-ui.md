---
paths:
  - "public/frontend/sources/application.js"
  - "public/frontend/sources/interfacemodules/**"
  - "public/frontend/locales/**"
  - "public/css/**"
  - "src/client/**"
  - "src/views/**"
---

# Editor UI, views and client code

## Escaping (applies to every view and client file)

- Data in a `<script>` tag: `<%- safeJsonForScript(data) %>`, never bare `JSON.stringify()`.
- Values in client-built HTML, attributes included: `escapeHtml()` from `map-orchestrator.ts`.
- Inline `<script>` needs `nonce="<%= cspNonce %>"`.

## Style (Mind the Skills Gap)

- Colours, radii, fonts and Bootstrap parts come from `public/css/design-system.css`, loaded after Bootstrap on every page.
  `editor.css` and `app.css` only do layout: use the tokens, no own colours, shadows or text below 16px.
- The map is not part of that style. `#canvas-container` pins the font, text and link colour that map text inherits;
  `#canvas` gets an outline instead of a border, because a border shifts the map. Pinned by `app-style.spec.ts`.
- `bootstrap.min.css` sets `font-smoothing: antialiased`: thinner text on a Mac. The application resets it, the map keeps it.
- Toast classes get their colours and position there too, so a standalone host page (`loadInterface()`) has to load that file.
- Model for details the design system leaves open: SkillsMap Studio (same islands, dock, menus and dialogs).
- The brand bar and mark appear only without an organization or for the default one. Other organizations get one line of text.

## Messages and dialogs

- API errors carry English `error` plus `code` and `params`; the editor shows `i18n_error_<code>` (`apiErrorText()`), which says what to do. A new
  error needs a code and a text in all five locale files.
- A dialog that can open on top of another one goes through `showDialog()`: the lower dialog takes the focus back while
  the new one opens, and Escape then closes the wrong one.
- `t()` returns unescaped text: set it with `textContent`, never as HTML.

## UI Architecture

- `editor.ejs` is the single view for all map routes (`/maps/new`, `/maps/:id/edit`, `/maps/shared/:code`).
- Dashboard = Bootstrap modal (`#dashboardModal`). Login = in-editor modal. No separate pages.
- Post-login UI update via `updateUIAfterLogin()` — toggles `d-none` classes, no page reload.
- Navbar renders both auth states with conditional `d-none` classes for JS toggling.
- Welcome modal shows whenever `__IS_NEW_MAP__` (= server rendered `map === null`). "Nieuwe kaart" from inside the editor
  is a full navigation to `/maps/new`, so it sets the one-shot `mm-skip-welcome` sessionStorage flag, consumed in `init()`.
- Read-only (`/shared/:code`) is strictly view-only (since 1.2.19): the engine mounts with `viewOnly: true`
  (`config.applicationConfig.viewOnly`), which makes `setMapEventListeners()` skip all canvas editing listeners —
  pan/zoom keeps working because `canvasgestures.js` sits on the scroll wrapper, not the SVG. The view renders no
  tool dock, station panel, upload inputs, login/share/save/legend modals, or user menu; only the export dropdown
  (PNG/SVG/JSON), manual/video, language switch, "Nieuwe kaart" and the "Bewerk een kopie" button remain. There is
  no share button — the page URL is the share link. "Bewerk een kopie" links to `GET /shared/:code/copy` (since
  1.2.20): same public-map lookup, but renders the editor in normal edit mode with `copyMode: true` — the footer
  then omits `__MAP_ID__` (first save POSTs a new map) and injects `__COPY_TITLE__` ("Kopie van …") as save-modal
  prefill. The copy page runs under the shared map's org, so login-from-there targets that org (existing behavior).
  Pinned by the "strictly view-only" and `/shared/:code/copy` tests in `shared.test.ts`.

## Legacy Frontend Integration

- Dual-mode: `loadInterface()` for standalone, `MetroMapEngine.mount()` for fullstack.
- `assetBasePath`: `''` (standalone) vs `'frontend/'` (fullstack) — controls locale/SVG fetch paths.
- Orchestrator uses `waitForEngine()` polling — ES module load order is not guaranteed.
- `map.content` is a JSON string in SQLite — must `JSON.parse()` before injecting into EJS.

## Editor UI Fixes from the First Browser Run (2026-12-17, asset 1.2.27)

- **Tooltips**: `application.js` keeps every Bootstrap tooltip and hides them all on any `pointerdown`
  (capture). Bootstrap shows them on focus too, so a clicked button inside a popover kept its tooltip — over the
  palette's "+" or stuck at (0,0) once the popover closed. `.tooltip { pointer-events: none }` stops one from
  eating a click; the i18n loop calls `hide()` before `setContent()`, which otherwise re-shows a stuck tooltip.
- **Language is remembered** in `localStorage` (`mm-language`); `reflectLanguage()` keeps `<html lang>`, the
  hidden `#languageSelector` and the hamburger buttons in step. `editor-header.ejs` is `lang="nl"`.
- **Accessible names follow the language**: `data-i18n-label="i18n_…"` sets `aria-label` (and `title`, when
  present) in `updatePageContentWithi18n()`. Markup defaults are Dutch.
- The metroline legend boxes are `fill="none"` and therefore not hit-testable; `#legenda .metroLineBox
  { pointer-events: all }` makes a click anywhere on an item open the legend modal (CSS only, exports unchanged).
- **JSON import**: the one map upload (`#uploadMap`, hamburger menu + welcome screen) takes SVG *and* JSON;
  `uploadMapOrJSON()` routes by extension/MIME. Export was already in the export menu.
- `loadJSON` parses and validates **before** clearing the canvas (it used to clear first, so an invalid map
  file wiped the user's work), takes an undo snapshot, and restores the previous map if `fromJSON` throws.
  An SVG upload (`loadMap(…, trusted=false)`) is undoable too.
- **`mapLoaded` vs `mapImported`**: `mapLoaded` also fires on undo and `clearMap` (both reload a snapshot via
  `loadMap`). The orchestrator used to reset `__MAP_ID__` on it, so one undo made the next save of a stored map
  create a **duplicate**. It now listens to `mapImported`, fired only for outside content (untrusted
  `loadMap`, `loadJSON`). Undoing an import keeps the reset map id — saving then creates a new map, never
  overwrites the wrong one.

## i18n

- `updatePageContentWithi18n()` matches by `id="i18n_*"` (unique) or `class="i18n_*"` (multiple), sets `textContent`. Tooltips via `data-i18n-key` → `data-bs-title`.
- For dynamic JS-rendered content: use `class="i18n_*"` and call `updatePageContentWithi18n()` after DOM insertion.
- Strings built in client TS (toasts, inline errors) go through `t(key, fallback)` in `map-orchestrator.ts` — the
  class-based mechanism above only covers static markup.
- Locale files: `public/frontend/locales/{nl,en,de,fr,es}.json`, keys prefixed `i18n_`.

## Asset Cache Busting

- All own CSS/JS assets carry the same `?v=X.Y.Z`. CDN assets keep their own URLs — do NOT change those.
- **CDN + SRI rule**: always pin an exact version AND file path in CDN URLs (e.g. `toastify-js@1.12.0/src/toastify.js`). An unversioned URL with an `integrity` hash WILL break when the CDN resolves it to different content (happened 2026-08-06 with toastify-js — browser blocked the script, all toasts dead).
- **And the file must really exist in the npm package.** jsDelivr minifies a missing `*.min.js`/`*.min.css` on
  the fly, and that output can change — `toastify-js@1.12.0` ships no min files, so the pinned
  `src/toastify.min.js` hash broke again (found 2026-12-17). Check with `npm pack <pkg>@<ver>` and hash the file
  from the tarball. Both `showToast` (orchestrator) and `showAlert` (legacy) fall back to a plain fixed div when
  `Toastify` is missing, so a blocked CDN script no longer silences every error message.
- `npm run bump` raises the patch version everywhere and sets the date-based `appVersion` in `config.js` (shown in the
  hamburger menu). Run it once before a push that touches CSS/JS. `npm run verify` fails on mixed versions: two
  versions of one ES module load as two separate module instances.

`scripts/browser-core-flow.js` is the fixed browser regression (Playwright MCP). It depends on element ids in the editor;
when an id or the welcome window changes, update the script in the same change.
