/**
 * Unit tests for safeJsonForScript utility.
 * Verifies that dangerous characters are properly escaped
 * to prevent XSS when injecting JSON into <script> tags.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { safeJsonForScript } from '../../src/utils/safe-json.js';

describe('safeJsonForScript', () => {
  it('serializes plain objects without modification', () => {
    const result = safeJsonForScript({ name: 'test', count: 42 });
    assert.equal(result, '{"name":"test","count":42}');
  });

  it('escapes < to prevent </script> breakout', () => {
    const result = safeJsonForScript({ html: '</script><script>alert(1)</script>' });
    assert.ok(!result.includes('<'), `Result should not contain "<": ${result}`);
    assert.ok(result.includes('\\u003c'));
  });

  it('escapes > characters', () => {
    const result = safeJsonForScript({ text: 'a > b' });
    assert.ok(!result.includes('>'), `Result should not contain ">": ${result}`);
    assert.ok(result.includes('\\u003e'));
  });

  it('escapes & characters', () => {
    const result = safeJsonForScript({ text: 'a & b' });
    assert.ok(!result.includes('&'), `Result should not contain "&": ${result}`);
    assert.ok(result.includes('\\u0026'));
  });

  it('handles nested objects with dangerous content', () => {
    const result = safeJsonForScript({
      data: { content: '<img onerror="alert(1)">' },
    });
    assert.ok(!result.includes('<'));
    assert.ok(!result.includes('>'));
  });

  it('handles empty objects', () => {
    assert.equal(safeJsonForScript({}), '{}');
  });

  it('handles null', () => {
    assert.equal(safeJsonForScript(null), 'null');
  });

  it('handles strings with all three dangerous characters', () => {
    const result = safeJsonForScript('<script>alert("x&y")</script>');
    assert.ok(!result.includes('<'));
    assert.ok(!result.includes('>'));
    assert.ok(!result.includes('&'));
    // The result should still be valid JSON when parsed
    const parsed = JSON.parse(result.replace(/\\u003c/g, '<').replace(/\\u003e/g, '>').replace(/\\u0026/g, '&'));
    assert.equal(parsed, '<script>alert("x&y")</script>');
  });

  it('preserves unicode characters that are not dangerous', () => {
    const result = safeJsonForScript({ text: 'café ñ 日本語' });
    const parsed = JSON.parse(result);
    assert.equal(parsed.text, 'café ñ 日本語');
  });
});
