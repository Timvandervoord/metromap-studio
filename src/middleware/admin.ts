/**
 * @fileoverview Global admin authentication middleware.
 *
 * Provides middleware for the `/admin` panel and `/api/organizations` routes.
 * Unlike `requireAuth` (which is org-scoped), these middleware functions check
 * ALL org auth entries in the session to find a user with `role === "ADMIN"`.
 *
 * Two variants:
 * - `requireGlobalAdmin` — for page routes (redirects to login / renders 403)
 * - `requireGlobalAdminApi` — for API routes (returns JSON 401/403)
 *
 * @module middleware/admin
 * @requires {@link module:config/db} - For user lookup
 */
import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/db.js';

/**
 * Resolve the admin user from any org auth entry in the session.
 *
 * Iterates over all unique userIds in `session.orgAuth` and checks each
 * against the database for `role === "ADMIN"`. Returns the first match.
 * This allows an admin logged in at any org to access global admin routes.
 *
 * @param req - Express Request with session data
 * @returns The admin user `{ id, email, role }`, or `null` if no admin found
 */
async function resolveAdminUser(req: Request) {
  const orgAuth = req.session.orgAuth;
  if (!orgAuth || Object.keys(orgAuth).length === 0) return null;

  const userIds = [...new Set(Object.values(orgAuth))];

  // Single query: find any admin among all authenticated users
  return prisma.user.findFirst({
    where: { id: { in: userIds }, role: 'ADMIN' },
    select: { id: true, email: true, role: true },
  });
}

/**
 * Core admin check shared by page and API middleware.
 *
 * @param req - Express Request with session data
 * @param res - Express Response
 * @param next - Next middleware
 * @param respondUnauth - Called when no session exists (401/redirect)
 * @param respondForbidden - Called when session exists but user is not admin (403)
 */
async function checkGlobalAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
  respondUnauth: () => void,
  respondForbidden: () => void,
): Promise<void> {
  const user = await resolveAdminUser(req);
  const hasSession = req.session.orgAuth && Object.keys(req.session.orgAuth).length > 0;

  if (!user && !hasSession) {
    respondUnauth();
    return;
  }

  if (!user) {
    respondForbidden();
    return;
  }

  res.locals.user = user;
  next();
}

/**
 * Require global admin access for page routes.
 *
 * Three possible outcomes:
 * 1. No session at all → redirect to `/public/auth/login`
 * 2. Session exists but no ADMIN user → render 403 error page
 * 3. ADMIN user found → set `res.locals.user` and continue
 *
 * @middleware
 */
export async function requireGlobalAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  return checkGlobalAdmin(req, res, next,
    () => res.redirect('/public/auth/login'),
    () => res.status(403).render('error', {
      title: 'Forbidden',
      message: 'Super admin access required.',
      status: 403,
    }),
  );
}

/**
 * Require global admin access for API routes.
 *
 * Same logic as `requireGlobalAdmin` but returns JSON errors:
 * - No session → 401 `{ error: "Authentication required" }`
 * - Not admin → 403 `{ error: "Super admin access required" }`
 *
 * @middleware
 */
export async function requireGlobalAdminApi(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  return checkGlobalAdmin(req, res, next,
    () => { res.status(401).json({ error: 'Authentication required' }); },
    () => { res.status(403).json({ error: 'Super admin access required' }); },
  );
}
