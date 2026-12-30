/**
 * @fileoverview Admin panel API routes — DELETE operations for admin UI.
 *
 * Mounted globally at `/admin/api` in `app.ts`. All routes are protected
 * by `requireGlobalAdminApi` middleware (ADMIN role required, JSON responses).
 *
 * These routes are called via `fetch()` from the admin EJS views when the
 * admin clicks a delete button. Success returns 204, errors return JSON.
 *
 * @module modules/admin/admin.api.routes
 * @requires {@link module:middleware/admin} - Global admin API authentication
 * @requires {@link module:modules/admin/admin.service} - Delete operations
 */
import { Router, Request, Response } from 'express';
import { requireGlobalAdminApi } from '../../middleware/admin.js';
import * as AdminService from './admin.service.js';
import * as ReleaseNoteService from './release-note.service.js';

export const adminApiRoutes = Router();

adminApiRoutes.use(requireGlobalAdminApi);

/**
 * Delete a user by ID.
 *
 * Safety check: cannot delete your own admin account (prevents lockout).
 *
 * @route DELETE /admin/api/users/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {204} No content on success.
 * @returns {400} If attempting to delete own account.
 */
adminApiRoutes.delete('/users/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const currentUserId = res.locals.user!.id;

  if (id === currentUserId) {
    res.status(400).json({ error: 'Cannot delete your own account' });
    return;
  }

  await AdminService.deleteUser(id, currentUserId);
  res.status(204).end();
});

/**
 * Delete a map by ID (any map, any organization).
 *
 * @route DELETE /admin/api/maps/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {204} No content on success.
 */
adminApiRoutes.delete('/maps/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  await AdminService.deleteMap(id);
  res.status(204).end();
});

/**
 * Delete an organization by ID.
 *
 * Safety check: cannot delete the default organization.
 * Cascade deletes all related members and maps.
 *
 * @route DELETE /admin/api/organizations/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {204} No content on success.
 * @returns {400} If attempting to delete the default organization.
 */
adminApiRoutes.delete('/organizations/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  try {
    await AdminService.deleteOrganization(id);
    res.status(204).end();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Cannot delete organization';
    res.status(400).json({ error: message });
  }
});

/**
 * Delete a release note by ID.
 *
 * @route DELETE /admin/api/release-notes/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {204} No content on success.
 */
adminApiRoutes.delete('/release-notes/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  await ReleaseNoteService.deleteReleaseNote(id);
  res.status(204).end();
});
