/** Station panel: absent on the view-only share page, closed after undo or import. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const MODULE = '../../public/frontend/sources/interfacemodules/stationeditor.js';

/** Load the module against a fresh document; the query string gives a new module instance. */
async function load(body: string, instance: string) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`);
  const hooks: Record<string, (arg?: unknown) => void> = {};
  const map = { addHook: (name: string, fn: (arg?: unknown) => void) => { hooks[name] = fn; } };
  Object.assign(dom.window, { metromapApp: { map, getTool: () => 'moveTool' } });
  Object.assign(globalThis, { document: dom.window.document, window: dom.window });
  const panel = await import(`${MODULE}?${instance}`);
  panel.addStationEditorHooks();
  return { document: dom.window.document, hooks, panel };
}

describe('station panel', () => {
  it('ignores station events on a page without the panel (PNG export on /shared/:code)', async () => {
    const { hooks } = await load('', 'view-only');
    for (const name of ['unSelectStation', 'movingStation', 'movedStation']) {
      assert.doesNotThrow(() => hooks[name]!(null), name);
    }
  });

  it('closes when the map is reloaded, because no station is selected any more', async () => {
    const { document, panel } = await load('<div id="stationEditor" class="stationEditorShow"></div>', 'editor');
    const el = document.getElementById('stationEditor')!;
    panel.showStationEditor();
    panel.addStationEditorHooks(); // every undo and import re-registers the hooks
    assert.equal(el.className, 'stationEditorHidden');
  });
});
