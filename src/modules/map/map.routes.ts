/**
 * @fileoverview MapProject page routes — serves the editor HTML pages.
 *
 * Mounted under `/:orgSlug/maps/` via the org-scoped router in `app.ts`.
 * The editor is the only page — there is no separate dashboard or list page.
 * The dashboard is rendered as a Bootstrap modal within the editor.
 *
 * Route structure:
 * - `GET /maps` → redirects to `/maps/new`
 * - `GET /maps/new` → blank editor (no auth required)
 * - `GET /maps/:id/edit` → existing map editor (auth required)
 *
 * @module modules/map/map.routes
 * @requires {@link module:middleware/auth} - Authentication middleware for edit routes
 * @requires {@link module:modules/map/map.controller} - Route handlers
 */
import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import * as MapController from './map.controller.js';

export const mapRoutes = Router({ mergeParams: true });

/** GET /maps — Redirect to new editor within the org */
mapRoutes.get('/', (_req, res) => {
  res.redirect(`/${res.locals.orgSlug}/maps/new`);
});

/** GET /maps/new — New blank editor (accessible to all) */
mapRoutes.get('/new', MapController.newEditor);

/** GET /maps/:id/edit — Edit an existing map (auth required) */
mapRoutes.get('/:id/edit', requireAuth, MapController.editMap);
