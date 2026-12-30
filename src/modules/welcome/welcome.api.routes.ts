/**
 * @fileoverview Welcome screen API — provides data for the welcome modal.
 *
 * Returns the latest release note and the user's 3 most recent maps.
 * No auth required — works for both logged-in and anonymous users.
 * Mounted under `/:orgSlug/api/` via the org-scoped router in `app.ts`.
 *
 * @module modules/welcome/welcome.api.routes
 * @requires {@link module:modules/admin/release-note.service} - Latest release note
 * @requires {@link module:modules/map/map.service} - User's recent maps
 */
import { Router, Request, Response } from 'express';
import { getLatestReleaseNote } from '../admin/release-note.service.js';
import { getUserMaps } from '../map/map.service.js';

export const welcomeApiRoutes = Router({ mergeParams: true });

/**
 * Get welcome screen data: latest release note + user's 3 most recent maps.
 *
 * @route GET /:orgSlug/api/welcome
 * @returns {{ releaseNote: ReleaseNote | null, recentMaps: MapProject[] }}
 */
welcomeApiRoutes.get('/welcome', async (req: Request, res: Response) => {
  const releaseNote = await getLatestReleaseNote();

  let recentMaps: Awaited<ReturnType<typeof getUserMaps>> = [];
  const user = res.locals.user;
  const orgId = res.locals.organization?.id;

  if (user && orgId) {
    recentMaps = await getUserMaps(user.id, orgId, 3);
  }

  res.json({ releaseNote, recentMaps });
});
