/**
 * @fileoverview Express module augmentation for MetroMap Studio.
 *
 * Extends the Express `Response.locals` and `SessionData` interfaces with
 * application-specific properties. These augmentations ensure type safety
 * across middleware, controllers, and EJS templates.
 *
 * Properties on `Locals` are set by various middleware:
 * - `cspNonce`, `csrfToken`, `env`, `safeJsonForScript`, `turnstileSiteKey` — set in {@link module:app}
 * - `user` — set by {@link module:middleware/organization.attachOrgUser}
 * - `organization`, `orgSlug`, `orgConfig` — set by {@link module:middleware/organization.resolveOrganization}
 * - all four of the above — set by the shared-map controllers on the global
 *   `/shared/:code` routes, which run outside the org router
 *   ({@link module:modules/map/map.controller})
 * - `readOnly` — set by {@link module:modules/map/map.controller.viewSharedMap}
 * - `flash`, `setFlash` — set by {@link module:middleware/flash.flashMiddleware}
 *
 * @module @types/express
 */
import 'express-session';

declare module 'express-serve-static-core' {
  /**
   * Extended Express Response locals available to all EJS templates and middleware.
   *
   * All properties are optional because they are populated progressively
   * by different middleware in the request pipeline.
   */
  interface Locals {
    /** Base64-encoded CSP nonce for inline `<script>` tags. Generated per-request in app.ts. */
    cspNonce?: string;
    /** CSRF token for forms and API calls. Injected into templates via `window.__CSRF_TOKEN__`. */
    csrfToken?: string;
    /** Current `NODE_ENV` value (`"development"` | `"production"` | `"test"`). */
    env?: string;
    /**
     * XSS-safe JSON serializer for `<script>` tag injection.
     * Escapes `<`, `>`, `&` to Unicode escapes to prevent script breakout.
     * @see {@link module:utils/safe-json.safeJsonForScript}
     */
    safeJsonForScript?: (data: unknown) => string;
    /** Cloudflare Turnstile site key for CAPTCHA widget. Empty string if not configured. */
    turnstileSiteKey?: string;
    /**
     * Authenticated user for the current organization context.
     * Set by `attachOrgUser` middleware. `null` if the user is not logged in
     * for the current org, or if no org context exists (global routes).
     */
    user?: { id: string; email: string; role: string } | null;
    /**
     * Current organization resolved from the `:orgSlug` URL parameter.
     * Set by `resolveOrganization` middleware. Undefined on global routes
     * (e.g. `/health`, `/shared/:code` before manual lookup).
     */
    organization?: {
      id: string;
      slug: string;
      name: string;
      isDefault: boolean;
      /** Raw JSON string of org config overrides. Parse with `JSON.parse()`. */
      config: string;
    };
    /** Shorthand for `organization.slug`. Convenience for URL construction in templates. */
    orgSlug?: string;
    /** Parsed organization config overrides as a plain object. Derived from `organization.config`. */
    orgConfig?: Record<string, unknown>;
    /** When `true`, the editor is in read-only mode (shared map view). Hides save/share UI. */
    readOnly?: boolean;
    /**
     * Flash messages from the previous request, keyed by type (e.g. `"success"`, `"error"`).
     * Read in EJS templates. Set by the flash middleware from session data.
     */
    flash?: Record<string, string[]>;
    /**
     * Store a flash message for the next request.
     * Set by the flash middleware. Used in admin controllers for PRG feedback.
     */
    setFlash?: (type: string, message: string) => void;
  }
}

declare module 'express-session' {
  /**
   * Extended session data for multi-organization authentication.
   *
   * Authentication is per-organization: logging in at `/my-school` does NOT
   * grant access to `/my-lab`. Each org has its own entry in `orgAuth`.
   */
  interface SessionData {
    /**
     * Per-organization authentication state.
     * Keys are organization UUIDs, values are user UUIDs.
     * Set by `setOrgAuth()`, cleared by `session.destroy()`.
     */
    orgAuth?: Record<string, string>;
    /**
     * Flash messages for the next request, keyed by type (e.g. `"success"`, `"error"`).
     * Set by `res.locals.setFlash()`, consumed and cleared by `flashMiddleware`.
     */
    flash?: Record<string, string[]>;
    /**
     * Absolute session creation timestamp (ms since epoch).
     * Set on first request. Used by the absolute expiry middleware to
     * enforce a maximum session lifetime regardless of rolling cookie extension.
     */
    createdAt?: number;
  }
}
