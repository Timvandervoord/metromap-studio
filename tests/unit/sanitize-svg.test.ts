/**
 * Unit tests for SVG sanitization utility.
 * Tests DOMPurify-based sanitization of SVG content.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSvg } from '../../src/utils/sanitize-svg.js';

describe('sanitizeSvg', () => {
  it('preserves valid SVG elements', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" fill="red"/></svg>';
    const result = sanitizeSvg(input);
    assert.ok(result.includes('<rect'), 'Should keep rect element');
    assert.ok(result.includes('<svg'), 'Should keep svg element');
  });

  it('removes script tags from SVG', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="100" height="100"/></svg>';
    const result = sanitizeSvg(input);
    assert.ok(!result.includes('<script'), 'Should remove script tags');
    assert.ok(result.includes('<rect'), 'Should keep valid elements');
  });

  it('removes event handlers from SVG elements', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="alert(1)" width="100" height="100"/></svg>';
    const result = sanitizeSvg(input);
    assert.ok(!result.includes('onclick'), 'Should remove onclick handler');
    assert.ok(result.includes('<rect'), 'Should keep the rect element itself');
  });

  it('removes foreignObject elements', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body><script>alert(1)</script></body></foreignObject></svg>';
    const result = sanitizeSvg(input);
    assert.ok(!result.includes('foreignObject'), 'Should remove foreignObject');
    assert.ok(!result.includes('<script'), 'Should remove script inside foreignObject');
  });

  it('preserves allowed SVG elements (path, g, text, circle)', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><g><path d="M0 0L100 100"/><circle cx="50" cy="50" r="10"/><text x="10" y="20">Hello</text></g></svg>';
    const result = sanitizeSvg(input);
    assert.ok(result.includes('<path'), 'Should keep path');
    assert.ok(result.includes('<circle'), 'Should keep circle');
    assert.ok(result.includes('<text'), 'Should keep text');
    assert.ok(result.includes('<g'), 'Should keep g');
  });

  it('preserves SVG styling attributes', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="#ff0000" stroke="blue" stroke-width="2" opacity="0.5" width="100" height="100"/></svg>';
    const result = sanitizeSvg(input);
    assert.ok(result.includes('fill='), 'Should keep fill');
    assert.ok(result.includes('stroke='), 'Should keep stroke');
  });

  it('handles empty SVG', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const result = sanitizeSvg(input);
    assert.ok(result.includes('<svg'), 'Should keep empty SVG');
  });

  it('removes iframe elements', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100"/></svg><iframe src="http://evil.com"></iframe>';
    const result = sanitizeSvg(input);
    assert.ok(!result.includes('<iframe'), 'Should remove iframe');
  });

  it('preserves data attributes', () => {
    const input = '<svg xmlns="http://www.w3.org/2000/svg"><rect data-id="test" width="100" height="100"/></svg>';
    const result = sanitizeSvg(input);
    assert.ok(result.includes('data-id'), 'Should keep data attributes');
  });
});
