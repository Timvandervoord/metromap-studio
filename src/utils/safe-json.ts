/**
 * @fileoverview XSS-safe JSON serializer for inline `<script>` tag injection.
 *
 * `JSON.stringify()` does NOT escape `</script>`, which allows an attacker to
 * break out of a script context with crafted input (e.g. a map title containing
 * `</script><script>alert(1)</script>`). This utility escapes `<`, `>`, and `&`
 * to their Unicode escape equivalents, making the output safe for use in:
 *
 * ```html
 * <script nonce="...">
 *   window.__INITIAL_DATA__ = <%- safeJsonForScript(data) %>;
 * </script>
 * ```
 *
 * **Security note:** Use EJS raw output (`<%-`) not escaped (`<%=`), because the
 * function already handles escaping for the script context. Double-escaping would
 * produce literal `\u003c` strings in the JS runtime.
 *
 * @module utils/safe-json
 * @see Security audit F01 — Stored XSS via `__INITIAL_DATA__`
 */

/**
 * Safely serialize data for injection into an HTML `<script>` tag.
 *
 * Escapes characters that could break out of a script context:
 * - `<` → `\u003c` (prevents `</script>` breakout)
 * - `>` → `\u003e` (prevents tag injection)
 * - `&` → `\u0026` (prevents HTML entity interpretation)
 *
 * @param data - Any JSON-serializable value
 * @returns JSON string with HTML-unsafe characters escaped to Unicode
 *
 * @example
 * ```typescript
 * safeJsonForScript({ title: '</script><script>alert(1)</script>' });
 * // '{"title":"\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e"}'
 * ```
 */
export function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
