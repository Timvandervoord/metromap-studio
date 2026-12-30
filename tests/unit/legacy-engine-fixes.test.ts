/**
 * Unit tests for the legacy-engine review fixes (2026-12-17): legend labels on
 * import, editor overlays in exports/snapshots, palette restore, connection
 * stations at zoom, no-op undo steps and erasing the last line.
 *
 * The engine modules touch `document` at module scope, so a jsdom document is
 * installed before the dynamic imports (a static import would be hoisted above it).
 * Methods are called on small stand-in objects instead of a full metromap, which
 * needs layout APIs jsdom does not have.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

type Rect = { x: number; y: number; width: number; height: number };

let helpers: {
  mergeColorsIntoPalette(palette: string[], colors: unknown[]): number;
  clientRectToSvgUnits(
    rect: Rect,
    ctm: { a: number; d: number; e: number; f: number } | null,
    svgRect: { x: number; y: number },
  ): Rect;
  initialImagePosition(cw: number, ch: number, iw: number, ih: number): { x: number; y: number };
};
let StateManager: new (size?: number) => {
  stateStack: string[];
  redoStack: string[];
  saveState(map: { getCanvasContent(): string }): boolean;
  discardIfUnchanged(map: { getCanvasContent(): string }): boolean;
};
let designerProto: Record<string, (...args: unknown[]) => unknown>;
let validateJSON: (map: unknown) => boolean;
let metromapProto: Record<string, (...args: unknown[]) => unknown>;
let dom: JSDOM;

const ENGINE = '../../public/frontend/sources/metromapdesigner';

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><body></body>');
  const g = globalThis as Record<string, unknown>;
  g['document'] = dom.window.document;
  g['window'] = dom.window;

  helpers = (await import(`${ENGINE}/common.js`)) as unknown as typeof helpers;
  StateManager = (await import(`${ENGINE}/classes/stateManager.js`)).default;

  const ImportExport = (await import(`${ENGINE}/classes/importexport.js`)).default as new () => {
    validateJSON(map: unknown): boolean;
  };
  const importExport = new ImportExport();
  validateJSON = (map) => importExport.validateJSON(map);

  metromapProto = (await import(`${ENGINE}/classes/metromap.js`)).default.prototype;
  designerProto = (await import(`${ENGINE}/MetroMapDesigner.js`)).default.prototype;
});

/** A minimal valid map with one line and one station. */
function mapWithLine(line: Record<string, unknown>) {
  return {
    title: 'Kaart',
    dimensions: { width: 1440, height: 960 },
    metroLines: [
      {
        metroLineId: 'metrolinergb24013700',
        color: { r: 240, g: 137, b: 0 },
        segments: [{ start: { x: 0, y: 0 }, end: { x: 100, y: 0 } }],
        ...line,
      },
    ],
    stations: [
      {
        name: 'Start',
        type: 'A',
        shape: 'normal',
        position: { x: 50, y: 0 },
        orientation: 0,
        metroLines: ['metrolinergb24013700'],
      },
    ],
  };
}

function validates(map: unknown): true | string {
  try {
    validateJSON(map);
    return true;
  } catch (error) {
    return (error as Error).message;
  }
}

describe('JSON import accepts empty legend labels (L1)', () => {
  it('accepts an empty target group — optional in the legend editor', () => {
    assert.equal(validates(mapWithLine({ name: 'Lijn 1', targetGroup: '' })), true);
  });

  it('accepts a missing name and target group (fromJSON fills in placeholders)', () => {
    assert.equal(validates(mapWithLine({})), true);
  });

  it('still rejects a label that is not text', () => {
    assert.notEqual(validates(mapWithLine({ name: 'Lijn 1', targetGroup: 42 })), true);
  });
});

describe('getCanvasContent leaves editor overlays out (L2)', () => {
  function liveSvg() {
    const container = dom.window.document.createElement('div');
    container.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="1440" height="960" transform="scale(2)">
        <g id="gridLayer"><line x1="0" y1="0" x2="10" y2="0"/></g>
        <g id="imageLayer"><image id="img1" href="data:image/png;base64,AA=="/></g>
        <g class="stationGroup"><rect class="stationButton" style="stroke: red"/></g>
        <g class="stationGroup"><rect class="stationButton" style="opacity: 0"/></g>
        <g class="resize-handles"><rect class="resize-handle"/></g>
      </svg>`;
    return container.querySelector('svg')!;
  }

  it('drops grid, resize handles and the red selection stroke from the output', () => {
    const svgMap = liveSvg();
    const out = metromapProto['getCanvasContent']!.call({ svgMap }) as string;

    assert.doesNotMatch(out, /gridLayer/);
    assert.doesNotMatch(out, /resize-handle/);
    assert.doesNotMatch(out, /stroke: red/);
    assert.match(out, /stroke: transparent/);
    assert.match(out, /opacity: 0/, 'an unselected station keeps its own style');
    assert.match(out, /id="img1"/, 'the image itself stays');
    assert.doesNotMatch(out, /transform=/, 'the canvas transform is still stripped');
  });

  it('drops a leftover empty class attribute, so an untouched map compares equal', () => {
    const svgMap = liveSvg();
    const before = metromapProto['getCanvasContent']!.call({ svgMap }) as string;
    svgMap.querySelector('#img1')!.setAttribute('class', '');
    const after = metromapProto['getCanvasContent']!.call({ svgMap }) as string;

    assert.equal(after, before);
  });

  it('does not touch the live canvas', () => {
    const svgMap = liveSvg();
    metromapProto['getCanvasContent']!.call({ svgMap });

    assert.ok(svgMap.querySelector('#gridLayer'), 'grid still shown in the editor');
    assert.ok(svgMap.querySelector('.resize-handles'), 'handles still usable');
    assert.equal(svgMap.querySelector('.stationButton')!.getAttribute('style'), 'stroke: red');
  });

  it('updates station lines immediately when asked, before taking the snapshot', () => {
    const calls: string[] = [];
    const svgMap = liveSvg();
    metromapProto['getCanvasContent']!.call(
      {
        svgMap,
        updateAllStationMetrolineIds: (immediate: boolean) => calls.push(`update:${immediate}`),
      },
      true,
    );
    assert.deepEqual(calls, ['update:true']);
  });
});

describe('palette restore after reload (L3)', () => {
  it('adds line colors that are missing, in the palette spelling', () => {
    const palette = ['rgb(240, 137, 0)'];
    const added = helpers.mergeColorsIntoPalette(palette, ['rgb(12,34,56)']);
    assert.equal(added, 1);
    assert.deepEqual(palette, ['rgb(240, 137, 0)', 'rgb(12, 34, 56)']);
  });

  it('treats spacing variants and hex as the same color', () => {
    const palette = ['rgb(240, 137, 0)'];
    helpers.mergeColorsIntoPalette(palette, ['rgb(240,137,0)', '#f08900', 'rgb( 240 , 137 , 0 )']);
    assert.deepEqual(palette, ['rgb(240, 137, 0)']);
  });

  it('adds a repeated new color once and skips invalid input', () => {
    const palette: string[] = [];
    helpers.mergeColorsIntoPalette(palette, ['rgb(1,2,3)', 'rgb(1, 2, 3)', 'not-a-color', null, undefined]);
    assert.deepEqual(palette, ['rgb(1, 2, 3)']);
  });
});

describe('connection station box in SVG units (L4)', () => {
  const svgRect = { x: 100, y: 50 };

  it('is unchanged at 100% zoom', () => {
    const rect = { x: 300, y: 250, width: 40, height: 10 };
    const ctm = { a: 1, d: 1, e: 100, f: 50 };
    assert.deepEqual(helpers.clientRectToSvgUnits(rect, ctm, svgRect), { x: 200, y: 200, width: 40, height: 10 });
  });

  it('maps a 150% zoomed box back onto the same SVG position and size', () => {
    // The same station at (200, 200) size 40×10, seen through a 1.5× CSS scale
    const rect = { x: 100 + 200 * 1.5, y: 50 + 200 * 1.5, width: 60, height: 15 };
    const ctm = { a: 1.5, d: 1.5, e: 100, f: 50 };
    assert.deepEqual(helpers.clientRectToSvgUnits(rect, ctm, svgRect), { x: 200, y: 200, width: 40, height: 10 });
  });

  it('falls back to the old unscaled formula without a CTM', () => {
    const rect = { x: 300, y: 250, width: 40, height: 10 };
    assert.deepEqual(helpers.clientRectToSvgUnits(rect, null, svgRect), { x: 200, y: 200, width: 40, height: 10 });
  });
});

describe('position of a newly added image (L6)', () => {
  it('keeps the classic logo spot on the default 1440×960 canvas', () => {
    assert.deepEqual(helpers.initialImagePosition(1440, 960, 120, 80), { x: 1100, y: 60 });
  });

  it('pulls the image inside a narrow canvas instead of off-canvas', () => {
    assert.deepEqual(helpers.initialImagePosition(800, 600, 120, 80), { x: 660, y: 60 });
  });

  it('pins an image wider than the canvas to the left edge', () => {
    assert.deepEqual(helpers.initialImagePosition(300, 200, 500, 80), { x: 0, y: 60 });
  });

  it('keeps the default spot when the canvas size is unknown', () => {
    assert.deepEqual(helpers.initialImagePosition(0, 0, 120, 80), { x: 1100, y: 60 });
  });
});

describe('no undo steps that change nothing (L7)', () => {
  const mapShowing = (state: string) => ({ getCanvasContent: () => state });

  it('skips a snapshot identical to the last one', () => {
    const manager = new StateManager();
    assert.equal(manager.saveState(mapShowing('A')), true);
    assert.equal(manager.saveState(mapShowing('A')), false);
    assert.deepEqual(manager.stateStack, ['A']);
  });

  it('still records every real change', () => {
    const manager = new StateManager();
    manager.saveState(mapShowing('A'));
    manager.saveState(mapShowing('B'));
    manager.saveState(mapShowing('A'));
    assert.deepEqual(manager.stateStack, ['A', 'B', 'A']);
  });

  it('clears the redo stack also when the snapshot is skipped, as before', () => {
    const manager = new StateManager();
    manager.saveState(mapShowing('A'));
    manager.redoStack = ['X'];
    manager.saveState(mapShowing('A'));
    assert.deepEqual(manager.redoStack, []);
  });
});

describe('a click with the move tool leaves no undo step (1.2.27)', () => {
  const mapShowing = (state: string) => ({ getCanvasContent: () => state });

  it('discardIfUnchanged pops a snapshot nothing changed after', () => {
    const manager = new StateManager();
    manager.saveState(mapShowing('A'));
    manager.saveState(mapShowing('B'));
    assert.equal(manager.discardIfUnchanged(mapShowing('B')), true);
    assert.deepEqual(manager.stateStack, ['A']);
  });

  it('discardIfUnchanged keeps the snapshot when the map changed', () => {
    const manager = new StateManager();
    manager.saveState(mapShowing('A'));
    assert.equal(manager.discardIfUnchanged(mapShowing('A moved')), false);
    assert.deepEqual(manager.stateStack, ['A']);
  });

  /** Runs settlePointerSnapshot on a stub designer after a press with the move tool. */
  function settle(opts: { pushed: boolean; stack: string[]; now: string; redoBefore: string[] }) {
    const stateManager = new StateManager();
    stateManager.stateStack = [...opts.stack];
    stateManager.redoStack = [];
    const designer = {
      stateManager,
      map: mapShowing(opts.now),
      _pointerSnapshotTracked: true,
      _pointerSnapshotPushed: opts.pushed,
      _pointerRedoBackup: opts.redoBefore,
    };
    designerProto['settlePointerSnapshot']!.call(designer);
    return { stateManager, designer };
  }

  it('drops the press snapshot and restores redo after a plain click', () => {
    const { stateManager, designer } = settle({ pushed: true, stack: ['A', 'B'], now: 'B', redoBefore: ['C'] });
    assert.deepEqual(stateManager.stateStack, ['A']);
    assert.deepEqual(stateManager.redoStack, ['C'], 'a click must not cost the redo history');
    assert.equal(designer._pointerSnapshotTracked, false);
    assert.equal(designer._pointerRedoBackup, null);
  });

  it('keeps the snapshot and the cleared redo after a real drag', () => {
    const { stateManager } = settle({ pushed: true, stack: ['A', 'B'], now: 'B dragged', redoBefore: ['C'] });
    assert.deepEqual(stateManager.stateStack, ['A', 'B']);
    assert.deepEqual(stateManager.redoStack, []);
  });

  it('leaves an earlier, real step alone when the press snapshot was deduped', () => {
    const { stateManager } = settle({ pushed: false, stack: ['A', 'B'], now: 'B', redoBefore: ['C'] });
    assert.deepEqual(stateManager.stateStack, ['A', 'B']);
    assert.deepEqual(stateManager.redoStack, ['C']);
  });
});

describe('JSON import leaves the current map alone until it is valid (1.2.27)', () => {
  /** Stub designer with a canvas that currently shows `state`. */
  function designer(opts: { valid?: boolean; importFails?: boolean } = {}) {
    const calls: string[] = [];
    const d = {
      calls,
      canvas: 'current map',
      stateManager: new StateManager(),
      importExport: {
        validateJSON: () => {
          if (opts.valid === false) throw new Error('Missing metroLines');
          return true;
        },
      },
      map: {} as { getCanvasContent(): string; fromJSON(data: unknown): void },
      clearMap() {
        calls.push('clear');
        d.canvas = 'empty canvas';
      },
      loadMap(svg: string, trusted: boolean) {
        calls.push(`load:${trusted}`);
        d.canvas = svg;
      },
      runHooks(event: string) {
        calls.push(`hook:${event}`);
      },
    };
    d.map = {
      getCanvasContent: () => d.canvas,
      fromJSON: () => {
        if (opts.importFails) throw new Error('station without position');
        d.canvas = 'imported map';
      },
    };
    return d;
  }
  const load = (d: ReturnType<typeof designer>, json: string) =>
    designerProto['loadJSON']!.call(d, json);

  it('imports a valid file as one undo step and announces it as an import', () => {
    const d = designer();
    load(d, '{"metroLines":[]}');
    assert.equal(d.canvas, 'imported map');
    assert.deepEqual(d.stateManager.stateStack, ['current map'], 'undo brings the old map back');
    assert.deepEqual(d.calls.filter((c) => c.startsWith('hook:')), ['hook:mapLoaded', 'hook:mapImported']);
  });

  it('keeps the map when the file is not JSON', () => {
    const d = designer();
    assert.throws(() => load(d, 'not json'), /Failed to load map from JSON/);
    assert.equal(d.canvas, 'current map');
    assert.deepEqual(d.calls, []);
    assert.deepEqual(d.stateManager.stateStack, []);
  });

  it('keeps the map when the JSON is not a valid map — it used to be cleared first', () => {
    const d = designer({ valid: false });
    assert.throws(() => load(d, '{"title":"x"}'), /Missing metroLines/);
    assert.equal(d.canvas, 'current map');
    assert.ok(!d.calls.includes('clear'));
  });

  it('restores the previous map and leaves no undo step when the import breaks halfway', () => {
    const d = designer({ importFails: true });
    assert.throws(() => load(d, '{"metroLines":[]}'), /station without position/);
    assert.equal(d.canvas, 'current map');
    assert.ok(d.calls.includes('load:true'), 'restored as trusted content');
    assert.ok(!d.calls.includes('hook:mapImported'), 'a failed import does not reset the map id');
    assert.deepEqual(d.stateManager.stateStack, []);
  });
});

describe('erasing the last piece of line (L7)', () => {
  const segment = { getAttribute: () => 'line1' };
  const lineWith = (segments: number) => ({ getNumberOfLines: () => segments });
  const mapState = (lines: unknown[], stations: number) => ({
    lines,
    stations: Array.from({ length: stations }),
    getMetrolineWithId: (id: string) => (id === 'line1' ? lines[0] : null),
  });
  const canRemove = (state: unknown) =>
    metromapProto['canRemoveLineSegment']!.call(state, segment) as boolean;

  it('refuses the last segment of the last line while stations exist', () => {
    assert.equal(canRemove(mapState([lineWith(1)], 3)), false);
  });

  it('allows it without stations, with segments left, or with other lines', () => {
    assert.equal(canRemove(mapState([lineWith(1)], 0)), true);
    assert.equal(canRemove(mapState([lineWith(2)], 3)), true);
    assert.equal(canRemove(mapState([lineWith(1), lineWith(1)], 3)), true);
  });
});

describe('station formatting on import (B06)', () => {
  const NAME = { fontFamily: 'Arial', fontSize: 24, fontWeight: '700', fontStyle: 'italic', fill: 'rgb(255, 0, 0)' };

  /** Imports formatting into a freshly drawn station and returns its name and date tspans. */
  function restore(stationData: Record<string, unknown>) {
    const doc = dom.window.document;
    const group = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.innerHTML =
      '<text class="stationName" font-family="Barlow" font-size="14px" font-weight="600" fill="rgb(0, 0, 0)">' +
      '<tspan class="stationNameRule">Start</tspan>' +
      '<tspan class="stationDate" font-family="Barlow" font-size="12px" font-weight="300" fill="rgb(0, 0, 0)">1 mei</tspan>' +
      '</text>';
    metromapProto['restoreStationFormatting']!.call({}, { stationNameGroupLayer: group }, stationData);
    const read = (selector: string) => {
      const el = group.querySelector(selector)!;
      return ['font-family', 'font-size', 'font-weight', 'font-style', 'fill'].map((a) => el.getAttribute(a));
    };
    return { name: read('.stationNameRule'), date: read('.stationDate') };
  }

  it('keeps the default date look when the file has no dateFormatting', () => {
    const { name, date } = restore({ formatting: NAME });
    assert.deepEqual(name, ['Arial', '24px', '700', 'italic', 'rgb(255, 0, 0)']);
    // font-style must be explicit: without it the date inherits italic from the parent <text>.
    assert.deepEqual(date, ['Barlow', '12px', '300', 'normal', 'rgb(0, 0, 0)']);
  });

  it('restores name and date formatting independently', () => {
    const { name, date } = restore({
      formatting: NAME,
      dateFormatting: { fontFamily: 'Georgia', fontSize: 10, fontWeight: '400', fontStyle: 'normal', fill: 'rgb(0, 0, 255)' },
    });
    assert.deepEqual(name, ['Arial', '24px', '700', 'italic', 'rgb(255, 0, 0)']);
    assert.deepEqual(date, ['Georgia', '10px', '400', 'normal', 'rgb(0, 0, 255)']);
  });

  it('leaves a station without stored formatting as drawn', () => {
    const { name, date } = restore({});
    assert.deepEqual(name, [null, null, null, null, null]);
    assert.deepEqual(date, ['Barlow', '12px', '300', null, 'rgb(0, 0, 0)']);
  });
});
