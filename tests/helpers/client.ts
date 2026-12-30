/**
 * @fileoverview HTTP test client with automatic cookie management.
 *
 * Provides a lightweight fetch wrapper that persists cookies across requests,
 * mimicking browser behavior for integration tests. Redirects are NOT followed
 * (`redirect: 'manual'`) so tests can assert redirect status codes and `Location` headers.
 *
 * Includes CSRF token extraction utilities for testing protected endpoints.
 *
 * @module tests/helpers/client
 */

/**
 * Lightweight HTTP client that persists cookies across requests.
 *
 * Usage pattern:
 * 1. Create a client: `const client = new TestClient(baseUrl)`
 * 2. Fetch a page to get cookies + CSRF token: `await client.fetchCsrfToken('/org/maps/new')`
 * 3. Make authenticated requests: `await client.postJson('/org/api/maps', { ... }, { 'x-csrf-token': token })`
 *
 * Cookies are stored in a simple `Map<name, value>` — does not handle path/domain/expiry
 * attributes, which is sufficient for single-server integration tests.
 */
export class TestClient {
  private baseUrl: string;
  private cookies: Map<string, string> = new Map();

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  /**
   * Returns the stored value of a single cookie (URL-encoded, as received).
   * @param name - Cookie name, e.g. `"connect.sid"`.
   * @returns The cookie value, or `undefined` if not present.
   */
  getCookie(name: string): string | undefined {
    return this.cookies.get(name);
  }

  /** Returns the current cookies as a header string. */
  private getCookieHeader(): string {
    return [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  /** Parse and store cookies from Set-Cookie headers. */
  private storeCookies(res: Response): void {
    const setCookies = res.headers.getSetCookie?.() ?? [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0]; // Take "name=value" before attributes
      const eqIndex = pair.indexOf('=');
      if (eqIndex > 0) {
        const name = pair.substring(0, eqIndex).trim();
        const value = pair.substring(eqIndex + 1).trim();
        this.cookies.set(name, value);
      }
    }
  }

  /**
   * Execute a request with stored cookies. Does NOT follow redirects.
   * @param path - URL path (e.g. "/health")
   * @param options - Standard fetch options
   * @returns The raw Response
   */
  async request(path: string, options?: RequestInit): Promise<Response> {
    const headers: Record<string, string> = {};

    // Merge existing headers
    if (options?.headers) {
      const h = options.headers as Record<string, string>;
      for (const [k, v] of Object.entries(h)) {
        headers[k] = v;
      }
    }

    // Attach cookies
    const cookieHeader = this.getCookieHeader();
    if (cookieHeader) {
      headers['cookie'] = cookieHeader;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...options,
      redirect: 'manual',
      headers,
    });

    this.storeCookies(res);
    return res;
  }

  /**
   * GET request.
   * @param path - URL path
   */
  async get(path: string): Promise<Response> {
    return this.request(path);
  }

  /**
   * POST request with JSON body.
   * @param path - URL path
   * @param body - JSON-serializable body
   * @param extraHeaders - Additional headers (e.g. x-csrf-token)
   */
  async postJson(
    path: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    return this.request(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });
  }

  /**
   * PUT request with JSON body.
   * @param path - URL path
   * @param body - JSON-serializable body
   * @param extraHeaders - Additional headers
   */
  async putJson(
    path: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    return this.request(path, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });
  }

  /**
   * DELETE request.
   * @param path - URL path
   * @param extraHeaders - Additional headers
   */
  async delete(
    path: string,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    return this.request(path, {
      method: 'DELETE',
      headers: extraHeaders,
    });
  }

  /**
   * Get the CSRF token from a stored cookie.
   * The csrf-csrf library stores the token in a cookie.
   * In test mode (non-production), the cookie name is "csrf".
   * @returns The CSRF token value, or undefined
   */
  getCsrfToken(): string | undefined {
    // csrf-csrf stores a signed hash in the cookie; the actual token
    // must be extracted from the HTML or generated. For API tests,
    // we fetch a page first to get both the cookie and the token from the response.
    return this.cookies.get('csrf');
  }

  /**
   * Extract CSRF token from HTML response.
   * Checks multiple patterns: hidden input, inline script variable, meta tag.
   * @param html - HTML response body
   * @returns The CSRF token string, or null
   */
  static extractCsrfFromHtml(html: string): string | null {
    // Look for hidden input: <input type="hidden" name="_csrf" value="...">
    const inputMatch = html.match(/name="_csrf"\s+value="([^"]+)"/);
    if (inputMatch) return inputMatch[1];

    // Look for inline script: window.__CSRF_TOKEN__ = '...';
    const scriptMatch = html.match(/__CSRF_TOKEN__\s*=\s*'([^']+)'/);
    if (scriptMatch) return scriptMatch[1];

    // Look for meta tag: <meta name="csrf-token" content="...">
    const metaMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/);
    if (metaMatch) return metaMatch[1];

    return null;
  }

  /**
   * Fetch a page and extract the CSRF token for use in subsequent mutations.
   * Makes a GET request, parses the HTML for the token, and stores cookies.
   * @param pagePath - Path to fetch (e.g. "/:orgSlug/auth/login")
   * @returns The CSRF token string
   */
  async fetchCsrfToken(pagePath: string): Promise<string> {
    const res = await this.get(pagePath);
    const html = await res.text();
    const token = TestClient.extractCsrfFromHtml(html);
    if (!token) {
      throw new Error(`No CSRF token found in HTML from ${pagePath}`);
    }
    return token;
  }
}
