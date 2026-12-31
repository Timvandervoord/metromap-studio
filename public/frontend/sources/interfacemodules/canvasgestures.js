/**
 * @fileoverview Two-finger touch gestures for the canvas: pan and pinch-zoom.
 *
 * One finger belongs to the drawing engine (draw, drag, tap — see
 * MetroMapDesigner's pointer handlers); two fingers pan and zoom the canvas.
 * The canvas has `touch-action: none`, so the browser never scrolls or zooms
 * it natively — this module implements those gestures on top of the existing
 * scroll wrapper (`#canvas-scroll-wrapper`) and the zoom API in uifunctions.js
 * (`getZoom`/`setZoom`), mirroring how the right-click pan works for mice.
 *
 * When a second finger lands, any interaction the first finger started
 * (half-drawn line, station drag) is aborted via
 * `MetroMapDesigner.abortPointerInteraction()` before the gesture takes over.
 * From that moment until the last finger lifts, every touch event is kept away
 * from the engine — otherwise the engine adopts the second finger as a fresh
 * drawing pointer and a two-finger scroll leaves a metroline behind.
 *
 * Loaded for its side effects from application.js; a no-op on pages without
 * the canvas scroll wrapper (e.g. the legacy standalone interface).
 *
 * @module canvasgestures
 * @requires uifunctions
 */

import { getZoom, setZoom } from './uifunctions.js?v=1.2.35';

(function initCanvasGestures() {
  const wrapper = document.getElementById('canvas-scroll-wrapper');
  if (!wrapper) return;

  /** Active touch pointers on the canvas, by pointerId. */
  const pointers = new Map();

  /** Incremental gesture state between move events, or null when inactive. */
  let gesture = null;

  /**
   * True from the second finger until the last one lifts: the engine must not
   * see any of these touches, not even the single finger left over after one
   * of a pair is released.
   */
  let suppressEngine = false;

  /** Finger distance at the start of the gesture, for the pinch dead zone. */
  let startDist = 0;

  /** True once the fingers moved far enough apart/together to mean "zoom". */
  let zoomArmed = false;

  /** Fraction the finger distance must change before zooming starts. */
  const PINCH_DEAD_ZONE = 0.1;

  /**
   * Returns the distance and midpoint of the two active touches.
   * @returns {{dist: number, midX: number, midY: number}}
   * @private
   */
  function measure() {
    const [a, b] = [...pointers.values()];
    return {
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  /**
   * Starts (or restarts) the two-finger gesture and re-arms the pinch dead zone.
   * @private
   */
  function startGesture() {
    gesture = measure();
    startDist = gesture.dist;
    zoomArmed = false;
    wrapper.classList.add('is-panning');
  }

  /**
   * Keeps a touch event away from the engine's own handlers on the SVG.
   * @param {PointerEvent} e - The event to swallow.
   * @private
   */
  function swallow(e) {
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  }

  function endGesture(e) {
    if (!pointers.has(e.pointerId)) return;
    if (suppressEngine) swallow(e);

    pointers.delete(e.pointerId);

    if (pointers.size < 2 && gesture) {
      gesture = null;
      wrapper.classList.remove('is-panning');
    } else if (pointers.size === 2 && gesture) {
      // Dropping from three fingers to two: re-measure, otherwise the stale
      // midpoint of the old pair makes the canvas jump on the next move
      startGesture();
    }
    // Only once every finger is off the canvas may the engine act again —
    // the finger left over from a gesture must not start drawing
    if (pointers.size === 0) suppressEngine = false;
  }

  // Capture phase: see canvas touches before (and independent of) the engine's
  // own handlers on the SVG element — pointer capture retargets events to the
  // SVG, but ancestors still observe them during the capture phase.
  wrapper.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    // Only fingers on the canvas: touches on the grey wrapper background keep
    // native scrolling (touch-action: pan-x pan-y on the wrapper)
    if (!(e.target instanceof Element) || !e.target.closest('#canvas-container')) return;

    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size >= 2) {
      // Second finger: the engine stands down, the gesture takes over
      if (!suppressEngine) {
        suppressEngine = true;
        window.metromapApp?.abortPointerInteraction?.();
      }
      swallow(e);
      if (pointers.size === 2) startGesture();
    }
  }, { capture: true });

  wrapper.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    if (suppressEngine) swallow(e);

    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!gesture || pointers.size < 2) return;

    const current = measure();

    // Pinch: zoom anchored on the midpoint, incremental between events. Only
    // after the fingers clearly changed distance — the small jitter of a plain
    // two-finger scroll would otherwise rescale the canvas continuously
    if (gesture.dist > 0 && current.dist > 0) {
      if (!zoomArmed && startDist > 0) {
        zoomArmed = Math.abs(current.dist / startDist - 1) > PINCH_DEAD_ZONE;
      }
      if (zoomArmed) {
        setZoom(getZoom() * (current.dist / gesture.dist), current.midX, current.midY);
      }
    }

    // Pan: follow the midpoint movement
    wrapper.scrollLeft -= current.midX - gesture.midX;
    wrapper.scrollTop -= current.midY - gesture.midY;

    gesture = current;
  }, { capture: true });

  wrapper.addEventListener('pointerup', endGesture, { capture: true });
  wrapper.addEventListener('pointercancel', endGesture, { capture: true });
})();
