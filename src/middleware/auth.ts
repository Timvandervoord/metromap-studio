/**
 * @fileoverview Authentication middleware for org-scoped session verification.
 *
 * Provides the `requireAuth` middleware that gates routes behind authentication.
 * Authentication is per-organization: a session for `/my-school` does NOT grant
 * access to `/my-lab`. Must run AFTER `resolveOrganization` so that
 * `res.locals.organization` is available.
 *
 * @module middleware/auth
 * @requires {@link module:middleware/organization} - Must run first to set org context
 */
import { Request, Response, NextFunction } from 'express';

/**
 * Require an authenticated session for the current organization.
 *
 * Checks `res.locals.user` (set by `attachOrgUser` middleware, which validates
 * the user still exists in the DB and still has an active org membership).
 * Differentiates between API and page routes using `req.originalUrl`:
 * - API routes (URL contains `/api/`) → responds with `401 JSON`
 * - Page routes → redirects to `/:orgSlug/auth/login`
 *
 * @middleware
 * @param req - Express Request with session data
 * @param res - Express Response. Must have `res.locals.user` set by prior middleware.
 * @param next - Next middleware in the chain
 *
 * @example
 * ```typescript
 * // Protect a route (after resolveOrganization + attachOrgUser)
 * router.get('/:id/edit', requireAuth, MapController.editMap);
 * ```
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (res.locals.user) {
    next();
    return;
  }

  // API routes get JSON error, page routes get redirect
  const orgSlug = res.locals.orgSlug || 'public';
  if (req.originalUrl.includes('/api/')) {
    res.status(401).json({ error: 'Authentication required', code: 'session_expired' });
  } else {
    res.redirect(`/${orgSlug}/auth/login`);
  }
}
