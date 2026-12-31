---
paths:
  - "public/frontend/sources/metromapdesigner/**"
  - "public/frontend/sources/interfacemodules/canvasgestures.js"
  - "tests/unit/{legacy-engine-fixes,line-snap,station-name-layout}.test.ts"
---

# Drawing engine

File map, SVG layers and station codes: `CLAUDE_frontend.md`.

## Line Direction Snapping

- While drawing, a segment snaps to the nearest of horizontal / 45° / vertical based on the **angle**
  (`snapToMetroDirection()` in `common.js`, called from `metroline.js drawNewEndPosition()`). Tolerance therefore scales
  with line length: ~24 px of drift on a 50 px line, ~204 px on a 500 px line.
- Boundary: `gridConfig.lineDirectionSnapAngle` (default 22.5° = the three directions divided evenly), org-overridable
  via `configOverrides.gridConfig`. Clamped below 45° — at 45 the diagonal zone disappears.
- Replaced `lineChangeDirectionMargin`, which was **dead**: the old code zeroed `dx`/`dy` below the margin but then
  branched on `Math.sign(endY - startY)` of the *original* value, so only the 10 px grid rounding gave any tolerance
  (±4 px, regardless of line length). Raising that number changed nothing — verified by simulation at 25/50/100.
- Covered by `tests/unit/line-snap.test.ts`. `common.js` touches `document` at module scope, so the test installs a
  two-line stub and uses a **dynamic** import (a static one is hoisted above the stub).

## Touch Gestures

- `canvasgestures.js` owns two-finger pan/pinch on `#canvas-scroll-wrapper` (capture phase); `MetroMapDesigner`'s pointer
  handlers sit on the SVG inside it and own single-finger draw/drag/tap.
- From the second finger until **all** fingers lift, canvasgestures `stopPropagation()`s every tracked touch event
  (`suppressEngine`). Without that the engine adopts the second finger: `abortPointerInteraction()` nulls
  `activePointerId`, and the same pointerdown then bubbles into `pointerDownCanvas`, which press-drag-draws a metroline
  during a plain two-finger scroll. Clearing the latch at `pointers.size === 0` (not `< 2`) also stops the finger left
  over from a gesture from starting a new line.
- Pinch has a 10 % dead zone (`PINCH_DEAD_ZONE`): pan is always live, zoom only arms once the finger distance changed
  enough. Zoom stays incremental per event, so arming never snaps.

## Station Name / Date Layout

- A station's `<text class="stationName">` holds name tspans (`stationNameRule`) plus one `tspan.stationDate`; all have
  absolute `y=0`, so `dy` is an absolute offset per tspan, not cumulative.
- `wrapStationNameText(text, x, y, hasDate)` seeds `dy = -(lines * lineHeight) * 0.25` — a formula that already reserves
  a row for the date. With `hasDate = false` it adds `lineHeight / 2`, centring the name block on its own. The
  `hasDate = true` values are byte-identical to the pre-fix layout, so existing maps never shift; pinned by
  `tests/unit/station-name-layout.test.ts`.
- The (possibly empty) date tspan stays in the DOM — `updateSVG` and the `fromJSON` date formatting both find it via
  `querySelector("tspan.stationDate")`. Legacy SVGs can lack it entirely, hence the null guard.

## Canvas Resize & Images

- The SVG root has **no `viewBox`**, so anything outside `width`/`height` is clipped away and looks deleted.
- `metromap.clampImagesToCanvas()` pulls `#imageLayer` images back inside; called from `setDimensions` (resize) **and**
  at the end of `fromJSON` (import restores images ~90 lines after `setDimensions`, so the first call sees an empty layer).
- Sizes come from the `width`/`height` attributes first — during an import `getBBox()` returns zero because nothing is
  laid out yet. Position is clamped only; oversized images pin to 0,0 without rescaling.
- `canvasChangeSize` now takes an undo snapshot (it moves user content) and refreshes the image resize handles.

## Legacy Engine Review Fixes (2026-12-17, asset 1.2.26)

- **Legend labels**: an empty target group (optional in the legend editor) or name survives a reload —
  `fromJSON` only puts in "Doelgroep"/"Metrolijn" when the field is *missing*, and `validateJSON` accepts empty
  or missing labels (it used to reject our own export).
- **`getCanvasContent()` serializes a cleaned clone**: no `#gridLayer`, no `.resize-handles`, no red
  `stroke: red` selection on `.stationButton`. The live canvas is no longer touched (the grid used to be removed and
  redrawn). Feeds undo snapshots and SVG/PNG export; the orchestrator thumbnail strips the same set itself (it
  searched `#resize-handles` by id, but it is a class). `loadMap` drops stale handles and the image selection.
- **Palette**: `getAllMetrolineColors()` merges the colors of the lines on the map into the palette
  (`mergeColorsIntoPalette`, spacing-insensitive), so a "+" color is back after a reload.
- **Connection station detection** (`getDetectionBox`) calculates from the station's data, never from the screen: zoom
  scales what is on screen, and the rotation of a new or changed station is drawn a few frames later.
- **`fromJSON` tolerates a station with an unknown/missing line** (falls back to the first line, warns); only a
  station without a position, or a map without lines, is skipped. One bad station used to make the map unloadable.
- **Undo**: `saveState` skips a snapshot identical to the top (no more no-op steps from clicks) and returns
  `false` then. `cancelDrawMetroline` therefore pops only when `_drawSnapshotPushed` — popping unconditionally
  would drop an earlier, real step.
- `getCanvasContent(true)` updates station lines **immediately** (`updateAllStationMetrolineIds(true)`); the
  batched rAF update used to run after the export was taken.
- The last segment of the last line cannot be erased while stations exist (`canRemoveLineSegment`); the engine
  reports it via `onNotice(i18nKey, type)`, a callback set by `application.js` — the engine does not import
  `uifunctions.js`, which registers document listeners at module scope.
- New images get a unique id (was `imgLogo` for all) and `initialImagePosition()` keeps them inside a narrow canvas.
- **Move-tool clicks leave no undo step** (1.2.27): pointerdown still snapshots (a drag must be undoable),
  but `settlePointerSnapshot()` (pointerup/abort) drops it via `stateManager.discardIfUnchanged()` when nothing
  changed, and restores the redo stack the snapshot cleared. Only for `moveTool` — the text tool starts its
  editing after pointerup. `getCanvasContent` strips a leftover `class=""`, otherwise an untouched map never
  compared equal.
- Not changed on purpose: `<style>` stays in the DOMPurify SVG whitelist (exports embed fonts in `<style>`, so
  re-uploading an export would lose them) and JSON image `href`s are not restricted (canvas images may use
  relative paths). Both only affect the user's own upload/view.
- **Connection stations on import**: `fromJSON` keeps all lines a station was saved with; `updateAllStationMetrolineIds()`
  only detects lines again for one with a single line. Detection is an estimate, so never let it replace stored links.
  It needs the spatial index rebuilt after the segments are loaded. Every opened map used to lose the second line, and
  the next save stored that. Pinned by `tests/browser/old-maps.spec.ts`.
- **Connection stations while editing**: an action changes only the links it is about. Drawing or erasing goes through
  `updateLinksWithMetroline()`; full detection is for a station that was itself moved, turned or resized. Relinking all
  stations after every line dropped good links. Pinned by `tests/browser/station-links.spec.ts`.
- **Dragging a line** moves one segment (polyline) plus the stations linked to that line and lying on it
  (`isStationOnSegment`); joined segments stay. A normal station keeps its own line where lines overlap, otherwise it would
  be left behind at the next drag. Pinned by `tests/browser/line-move.spec.ts`.
- **Pointer moves are throttled** and the last one can be dropped: apply the position once more on release.
- **Undo reparses the map as HTML**, which makes unknown attribute names lowercase: read external ids with
  `readExternalId()`. Every undo used to drop them, and the next save stored that.
- **Spatial index**: query it with the bounds of the *rotated* rectangle plus one cell. The unrotated box missed lines
  at the ends of slanted and vertical stations.
- **Undo steps that change nothing** come from invisible differences in `getCanvasContent()`; strip those there
  (`class=""`, the `stroke-opacity` of highlighted lines). Preparing the canvas at startup ends with `clearStates()`.

## Station links on a shared map

- A station without a link has an empty `xlink:href`, which opens the page's `<base href>`. View-only maps cancel that click
  (`suppressEmptyLinkClick`). Do not drop the attribute instead: that changes stored maps and gives empty undo steps.

## Station Legend (configurable per map)

- `metromapStationLegenda` (`classes/stationlegenda.js`) manages `#legendaStations`; the DOM is the source of truth (undo snapshots re-parse the whole SVG). It adopts both the hand-drawn legacy block AND generated blocks: anchor = group translate + pill position derived from the header text transform (attribute parsing — works on detached SVG).
- Persisted as `stationLegend: {title, position, items: [{symbol, label}]}` in map JSON. Missing key (old maps) = keep canvas defaults; empty `items: []` is valid.
- The `#editStationType` dropdown is built by `stationEditor.refreshStationTypeOptions()` from the legend; station types not in the legend appear as "niet in legenda" options — never silently lost.
- Symbol renames cascade to stations via `map.remapStationTypes(mapping)` (single pass, swap-safe). Deleting a legend item does NOT retype stations.
- `stationLegendConfig` in `config.js` holds geometry derived from the original hand-drawn SVG — a 4-item legend renders pixel-identical. Org-overridable via `configOverrides.stationLegendConfig`.
