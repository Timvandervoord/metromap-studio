/**
 * @fileoverview Admin panel page routes — server-rendered admin UI.
 *
 * Mounted globally at `/admin` in `app.ts`. All routes are protected
 * by `requireGlobalAdmin` middleware (ADMIN role required).
 *
 * Includes:
 * - Users list (`/admin/users`)
 * - Organizations list + CRUD forms (`/admin/organizations`)
 * - Maps list (`/admin/maps`)
 *
 * Organization create/update use the PRG (Post-Redirect-Get) pattern
 * with flash messages for success feedback.
 *
 * @module modules/admin/admin.routes
 * @requires {@link module:middleware/admin} - Global admin authentication
 * @requires {@link module:modules/admin/admin.controller} - Route handlers
 */
import { Router } from 'express';
import { requireGlobalAdmin } from '../../middleware/admin.js';
import * as AdminController from './admin.controller.js';

export const adminRoutes = Router();

adminRoutes.use(requireGlobalAdmin);

/** GET /admin → redirect to users list */
adminRoutes.get('/', (_req, res) => {
  res.redirect('/admin/users');
});

/** GET /admin/users → users list */
adminRoutes.get('/users', AdminController.showUsers);

/** GET /admin/organizations → organizations list */
adminRoutes.get('/organizations', AdminController.showOrganizations);

/** GET /admin/organizations/new → new org form */
adminRoutes.get('/organizations/new', AdminController.showNewOrganizationForm);

/** GET /admin/organizations/:id/edit → edit org form */
adminRoutes.get('/organizations/:id/edit', AdminController.showEditOrganizationForm);

/** POST /admin/organizations → create org (PRG) */
adminRoutes.post('/organizations', AdminController.createOrganization);

/** POST /admin/organizations/:id → update org (PRG) */
adminRoutes.post('/organizations/:id', AdminController.updateOrganization);

/** GET /admin/maps → maps list */
adminRoutes.get('/maps', AdminController.showMaps);

/** GET /admin/release-notes → release notes list */
adminRoutes.get('/release-notes', AdminController.showReleaseNotes);

/** GET /admin/release-notes/new → new release note form */
adminRoutes.get('/release-notes/new', AdminController.showNewReleaseNoteForm);

/** GET /admin/release-notes/:id/edit → edit release note form */
adminRoutes.get('/release-notes/:id/edit', AdminController.showEditReleaseNoteForm);

/** POST /admin/release-notes → create release note (PRG) */
adminRoutes.post('/release-notes', AdminController.createReleaseNote);

/** POST /admin/release-notes/:id → update release note (PRG) */
adminRoutes.post('/release-notes/:id', AdminController.updateReleaseNote);
