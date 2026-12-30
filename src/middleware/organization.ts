/**
 * @fileoverview Organization resolution middleware and session helpers.
 *
 * Provides two Express middleware functions and three session helper functions:
 *
 * **Middleware (used in the org-scoped router):**
 * - `resolveOrganization` — Resolves `req.params.orgSlug` to an org record, sets `res.locals`
 * - `attachOrgUser` — Loads the authenticated user for the current org from the session
 *
 * **Session helpers (used by auth controllers):**
 * - `setOrgAuth(session, orgId, userId)` — Write auth state after login
 * - `startOrgSession(req, orgId, userId)` — Regenerate the session on login while
 *   keeping the same user's logins for other organizations
 * - `resolveOrgUser(session, orgId)` — Read auth state; also used by the global
 *   `/shared/:code` routes, which have no `:orgSlug` and so cannot use the middleware
 *
 * The middleware is mounted in `app.ts` on the `/:orgSlug` router:
 * ```
 * app.use('/:orgSlug', resolveOrganization, attachOrgUser, orgRouter);
 * ```
 *
 * @module middleware/organization
 * @requires {@link module:modules/organization/organization.service} - For org lookup
 * @requires {@link module:config/db} - For user lookup
 */
import { Request, Response, NextFunction } from 'express';
import { getOrganizationBySlug, parseOrgConfig } from '../modules/organization/organization.service.js';
import { prisma } from '../config/db.js';

/**
 * Resolve the organization from `req.params.orgSlug`.
 *
 * Looks up the organization by its URL-safe slug using the cached
 * `getOrganizationBySlug()` service. On success, populates:
 * - `res.locals.organization` — the full org record
 * - `res.locals.orgSlug` — shorthand for the slug
 * - `res.locals.orgConfig` — parsed JSON config overrides
 *
 * On failure (unknown slug), renders a 404 error page.
 *
 * @middleware
 * @param req - Express Request with `params.orgSlug`
 * @param res - Express Response. Populates `res.locals.organization`, `orgSlug`, `orgConfig`.
 * @param next - Next middleware in the chain
 */
export async function resolveOrganization(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const slug = req.params.orgSlug as string;

  const org = await getOrganizationBySlug(slug);

  if (!org) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'The requested page does not exist.',
      status: 404,
    });
    return;
  }

  res.locals.organization = org;
  res.locals.orgSlug = org.slug;
  res.locals.orgConfig = parseOrgConfig(org.config);

  next();
}

/**
 * Resolve the authenticated user for one organization from the session.
 *
 * Reads `session.orgAuth[orgId]` and verifies that the user still exists AND
 * is still a member of that org (ADMIN bypasses the membership check). Stale
 * entries — deleted users, revoked memberships — are removed from the session
 * as a side effect. Anonymous visitors cost no database query.
 *
 * Exists as a standalone function because the global `/shared/:code` routes
 * live outside the `/:orgSlug` router and therefore cannot use
 * {@link attachOrgUser}: they derive their org from the map, not the URL.
 * Both paths must share this logic — duplicating it risks treating a revoked
 * membership as authenticated.
 *
 * @param session - Express session data holding the per-org auth map
 * @param orgId - Organization UUID to resolve the user for
 * @returns The authenticated user, or `null` when not logged in for this org
 */
export async function resolveOrgUser(
  session: { orgAuth?: Record<string, string> },
  orgId: string,
): Promise<{ id: string; email: string; role: string } | null> {
  const userId = session.orgAuth?.[orgId];
  if (!userId) {
    return null;
  }

  // Verify user still exists AND is still a member of this org
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, role: true },
  });

  if (!user) {
    // User was deleted — clear stale session entry
    delete session.orgAuth![orgId];
    return null;
  }

  // Admins bypass the membership check
  if (user.role === 'ADMIN') {
    return user;
  }

  const membership = await prisma.organizationMember.findUnique({
    where: { userId_organizationId: { userId: user.id, organizationId: orgId } },
    select: { id: true },
  });

  if (!membership) {
    // Membership revoked — clear stale session entry
    delete session.orgAuth![orgId];
    return null;
  }

  return user;
}

/**
 * Attach the authenticated user for the current organization context.
 *
 * Thin wrapper around {@link resolveOrgUser} that writes the result to
 * `res.locals.user`. Must run AFTER `resolveOrganization` so that
 * `res.locals.organization` is set.
 *
 * @middleware
 * @param req - Express Request with session data
 * @param res - Express Response. Sets `res.locals.user` (User | null).
 * @param next - Next middleware in the chain
 */
export async function attachOrgUser(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const org = res.locals.organization;

  res.locals.user = org ? await resolveOrgUser(req.session, org.id) : null;

  next();
}

/**
 * Session helper: set authentication for an org.
 * @param session - Express session data
 * @param orgId - Organization UUID
 * @param userId - User UUID
 */
export function setOrgAuth(
  session: { orgAuth?: Record<string, string> },
  orgId: string,
  userId: string,
): void {
  if (!session.orgAuth) {
    session.orgAuth = {};
  }
  session.orgAuth[orgId] = userId;
}

/**
 * Log a user in to an organization: regenerate the session id, then write auth.
 *
 * `regenerate()` (session-fixation defence) starts from an empty session, which
 * used to drop every other org this browser was logged in to — logging in at
 * org B silently broke a still-open editor for org A (audit finding 8). Entries
 * for the **same user** are carried over; entries for anybody else are not, so
 * a second person logging in on a shared computer still ends the first one's
 * logins, as before.
 *
 * @param req - Express Request whose session is regenerated
 * @param orgId - Organization the user just verified for
 * @param userId - The verified user
 * @returns Resolves once the new session has been saved
 * @throws {Error} If the session store fails to regenerate or save
 */
export function startOrgSession(req: Request, orgId: string, userId: string): Promise<void> {
  const previous = req.session.orgAuth ?? {};
  const keep = Object.entries(previous).filter(([, uid]) => uid === userId);

  return new Promise((resolve, reject) => {
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        reject(regenErr);
        return;
      }
      for (const [otherOrgId, uid] of keep) {
        setOrgAuth(req.session, otherOrgId, uid);
      }
      setOrgAuth(req.session, orgId, userId);
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}
