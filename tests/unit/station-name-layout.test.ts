/**
 * Unit tests for wrapStationNameText — the vertical placement of a station's
 * name tspans. A station renders two lines: the name (possibly wrapped over
 * several tspans) and the date below it. When the date is empty the name block
 * has to move down half a line so it ends up where the name+date block was
 * centred, instead of hanging above the station shape.
 *
 * `common.js` creates a measurement canvas at module scope, so a minimal
 * `document` stub is installed before the dynamic import. A static import would
 * be hoisted above the stub and crash on load.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

interface StubElement {
  attrs: Record<string, string>;
  textContent: string;
  setAttribute(name: string, value: unknown): void;
  getAttribute(name: string): string | null;
}

type WrapFn = (
  text: string,
  x?: number,
  y?: number,
  hasDate?: boolean,
) => StubElement[];

let wrapStationNameText: WrapFn;
/** Line height the offsets are derived from (config.stationVisualConfig). */
let lineHeight: number;

function createStubElement(): StubElement {
  return {
    attrs: {},
    textContent: '',
    setAttribute(name: string, value: unknown) {
      this.attrs[name] = String(value);
    },
    getAttribute(name: string) {
      return name in this.attrs ? this.attrs[name]! : null;
    },
  };
}

/** The `dy` values of the produced tspans, in document order. */
function dyValues(tspans: StubElement[]): string[] {
  return tspans.map((tspan) => tspan.getAttribute('dy') as string);
}

before(async () => {
  (globalThis as Record<string, unknown>)['document'] = {
    createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
    createElementNS: () => createStubElement(),
  };

  const stationMod = await import(
    '../../public/frontend/sources/metromapdesigner/classes/station.js'
  );
  const configMod = await import('../../public/frontend/sources/metromapdesigner/config.js');

  const StationClass = stationMod.default as { prototype: Record<string, unknown> };
  const wrap = StationClass.prototype['wrapStationNameText'] as WrapFn;
  // The method uses no instance state, so it can be called on a bare object
  wrapStationNameText = (text, x, y, hasDate) =>
    (wrap as (...args: unknown[]) => StubElement[]).call({}, text, x, y, hasDate);

  lineHeight = (configMod as unknown as {
    stationVisualConfig: { stationNameLineHeight: number };
  }).stationVisualConfig.stationNameLineHeight;
});

describe('wrapStationNameText vertical placement', () => {
  it('uses a line height of 14px, the basis for every offset below', () => {
    assert.equal(lineHeight, 14);
  });

  describe('with a date (legacy layout — existing maps must not shift)', () => {
    it('places a single name line half a line above the origin', () => {
      assert.deepEqual(dyValues(wrapStationNameText('Kickoff', 0, 0, true)), ['-3.5px']);
    });

    it('spreads two name lines around the origin', () => {
      const name = 'Stationsnaam die over twee regels loopt';
      const tspans = wrapStationNameText(name, 0, 0, true);
      assert.equal(tspans.length, 2);
      assert.deepEqual(dyValues(tspans), ['-7px', '7px']);
    });

    it('defaults to the date layout when the flag is omitted', () => {
      assert.deepEqual(dyValues(wrapStationNameText('Kickoff', 0, 0)), ['-3.5px']);
    });
  });

  describe('without a date', () => {
    it('centres a single name line on the origin', () => {
      assert.deepEqual(dyValues(wrapStationNameText('Kickoff', 0, 0, false)), ['3.5px']);
    });

    it('shifts a two-line name down by half a line', () => {
      const name = 'Stationsnaam die over twee regels loopt';
      const tspans = wrapStationNameText(name, 0, 0, false);
      assert.equal(tspans.length, 2);
      assert.deepEqual(dyValues(tspans), ['0px', '14px']);
    });

    it('shifts a three-line name by the same half line', () => {
      const name = 'Een hele lange stationsnaam die zeker over drie regels loopt';
      const tspans = wrapStationNameText(name, 0, 0, false);
      assert.equal(tspans.length, 3);
      assert.deepEqual(dyValues(tspans), ['-3.5px', '10.5px', '24.5px']);
    });

    it('keeps the name block centred: the shift is exactly half a line', () => {
      const withDate = wrapStationNameText('Kickoff', 0, 0, true);
      const withoutDate = wrapStationNameText('Kickoff', 0, 0, false);
      const shift =
        parseFloat(withoutDate[0]!.getAttribute('dy') as string) -
        parseFloat(withDate[0]!.getAttribute('dy') as string);
      assert.equal(shift, lineHeight / 2);
    });
  });

  describe('wrapping behaviour is unchanged', () => {
    it('always produces at least one tspan, even for an empty name', () => {
      assert.equal(wrapStationNameText('', 0, 0, true).length, 1);
      assert.equal(wrapStationNameText('   ', 0, 0, false).length, 1);
    });

    it('keeps a short name on one line', () => {
      assert.equal(wrapStationNameText('Start', 0, 0, true).length, 1);
    });

    it('carries the x/y coordinates onto every tspan', () => {
      const tspans = wrapStationNameText('Start', 12, 34, true);
      assert.equal(tspans[0]!.getAttribute('x'), '12');
      assert.equal(tspans[0]!.getAttribute('y'), '34');
    });

    it('rejects non-string input', () => {
      assert.throws(
        () => wrapStationNameText(42 as unknown as string, 0, 0, true),
        /Invalid input text/,
      );
    });
  });
});
