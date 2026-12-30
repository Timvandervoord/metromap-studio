/**
 * @fileoverview Server-side SVG sanitisation using DOMPurify.
 *
 * Strips dangerous elements (`<script>`, `<foreignObject>`, event handlers)
 * from SVG content before it is stored in or served from the database.
 * Uses the same allowlist as the client-side legacy engine config.
 *
 * @module utils/sanitize-svg
 */
import DOMPurify from 'isomorphic-dompurify';

/**
 * SVG-safe tag allowlist — mirrors `METROMAP_DESIGNER_MAP_TAGS` from the
 * legacy engine config (`config.js`).
 */
const ALLOWED_TAGS = [
  'svg', 'animate', 'circle', 'clippath', 'cursor', 'defs', 'desc',
  'ellipse', 'filter', 'font-face', 'g', 'glyph', 'image', 'line',
  'marker', 'mask', 'metadata', 'path', 'pattern', 'polygon', 'polyline',
  'rect', 'stop', 'symbol', 'text', 'textpath', 'tspan', 'style', 'view',
  'a', 'title', 'lineargradient', 'radialgradient', 'fegaussianblur',
  'feoffset', 'femerge', 'femergenode', 'use',
];

/**
 * SVG-safe attribute allowlist — covers presentation, geometry, and xlink.
 */
const ALLOWED_ATTR = [
  'viewbox', 'xmlns', 'xmlns:xlink', 'id', 'class', 'style',
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'opacity',
  'fill-opacity', 'stroke-opacity', 'transform', 'font-family', 'font-size',
  'font-weight', 'font-style', 'text-anchor', 'dominant-baseline',
  'alignment-baseline', 'letter-spacing', 'text-decoration',
  'href', 'xlink:href', 'target', 'points', 'preserveaspectratio',
  'marker-start', 'marker-mid', 'marker-end', 'markerwidth', 'markerheight',
  'refx', 'refy', 'orient', 'markerunits', 'clip-path', 'mask',
  'gradientunits', 'gradienttransform', 'offset', 'stop-color', 'stop-opacity',
  'stddeviation', 'dx', 'dy', 'result', 'in', 'flood-color', 'flood-opacity',
  'patternunits', 'patterntransform', 'patterncontentunits',
  'data-*', 'role', 'aria-label', 'aria-hidden',
];

/**
 * Sanitise an SVG string, removing all potentially dangerous content.
 *
 * @param svg - Raw SVG string from user upload
 * @returns Sanitised SVG string safe for storage and serving
 */
export function sanitizeSvg(svg: string): string {
  return DOMPurify.sanitize(svg, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: true,
  });
}
