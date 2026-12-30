/**
 * Unit tests for snapToMetroDirection — the angle-based direction snapping used
 * while drawing metrolines. A line always resolves to horizontal, 45 degrees or
 * vertical; the boundary decides which one is closest.
 *
 * `common.js` creates a measurement canvas at module scope, so a minimal
 * `document` stub is installed before the dynamic import. A static import would
 * be hoisted above the stub and crash on load.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

type SnapFn = (
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  snapAngleDeg?: number,
) => { x: number; y: number };

let snapToMetroDirection: SnapFn;

before(async () => {
  (globalThis as Record<string, unknown>)['document'] = {
    createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 0 }) }) }),
  };
  const mod = await import('../../public/frontend/sources/metromapdesigner/common.js');
  snapToMetroDirection = mod.snapToMetroDirection as SnapFn;
});

describe('snapToMetroDirection', () => {
  describe('straight directions', () => {
    it('keeps a perfectly horizontal line horizontal', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 300, 0), { x: 300, y: 0 });
    });

    it('keeps a perfectly vertical line vertical', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 0, 300), { x: 0, y: 300 });
    });

    it('flattens a shallow angle to horizontal and keeps the full length', () => {
      // 300 across, 40 down -> 7.6 degrees, well inside the 22.5 boundary
      assert.deepEqual(snapToMetroDirection(0, 0, 300, 40), { x: 300, y: 0 });
    });

    it('straightens a steep angle to vertical', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 40, 300), { x: 0, y: 300 });
    });

    it('snaps relative to the start point, not the origin', () => {
      assert.deepEqual(snapToMetroDirection(100, 200, 400, 240), { x: 400, y: 200 });
    });
  });

  describe('diagonals', () => {
    it('keeps an exact 45 degree line untouched', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 200, 200), { x: 200, y: 200 });
    });

    it('lets the longest axis determine the diagonal length', () => {
      // 200 across, 150 down -> diagonal of 200 in both axes
      assert.deepEqual(snapToMetroDirection(0, 0, 200, 150), { x: 200, y: 200 });
      // and the other way around
      assert.deepEqual(snapToMetroDirection(0, 0, 150, 200), { x: 200, y: 200 });
    });

    it('keeps a short diagonal diagonal', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 30, 30), { x: 30, y: 30 });
    });
  });

  describe('boundary behaviour', () => {
    it('snaps to horizontal just inside the boundary', () => {
      // 100 across, 40 down -> 21.8 degrees
      assert.deepEqual(snapToMetroDirection(0, 0, 100, 40), { x: 100, y: 0 });
    });

    it('snaps to a diagonal just outside the boundary', () => {
      // 100 across, 45 down -> 24.2 degrees
      assert.deepEqual(snapToMetroDirection(0, 0, 100, 45), { x: 100, y: 100 });
    });

    it('honours a wider custom boundary', () => {
      // 24.2 degrees stays horizontal once the boundary moves to 30
      assert.deepEqual(snapToMetroDirection(0, 0, 100, 45, 30), { x: 100, y: 0 });
    });

    it('clamps a boundary of 45 or more so diagonals remain reachable', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 200, 200, 45), { x: 200, y: 200 });
      assert.deepEqual(snapToMetroDirection(0, 0, 200, 200, 90), { x: 200, y: 200 });
    });

    it('clamps a negative boundary to zero', () => {
      // Without a straight zone every non-axis line becomes a diagonal
      assert.deepEqual(snapToMetroDirection(0, 0, 300, 40, -10), { x: 300, y: 300 });
    });
  });

  describe('quadrants', () => {
    it('preserves direction signs in all four quadrants', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, 200, 150), { x: 200, y: 200 });
      assert.deepEqual(snapToMetroDirection(0, 0, -200, 150), { x: -200, y: 200 });
      assert.deepEqual(snapToMetroDirection(0, 0, 200, -150), { x: 200, y: -200 });
      assert.deepEqual(snapToMetroDirection(0, 0, -200, -150), { x: -200, y: -200 });
    });

    it('snaps to horizontal when moving left', () => {
      assert.deepEqual(snapToMetroDirection(0, 0, -300, 40), { x: -300, y: 0 });
    });
  });

  describe('degenerate input', () => {
    it('returns a zero-length point unchanged', () => {
      assert.deepEqual(snapToMetroDirection(50, 50, 50, 50), { x: 50, y: 50 });
    });
  });
});
