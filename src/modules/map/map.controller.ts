/**
 * @fileoverview MapProject controllers — page rendering for the map editor.
 *
 * These controllers render the `map/editor.ejs` view which hosts the legacy
 * MetroMap rendering engine. The editor view is used for three scenarios:
 * 1. **New map** (`/maps/new`) — blank canvas, `map: null`
 * 2. **Edit map** (`/maps/:id/edit`) — loads existing map data, requires auth
 * 3. **Shared map** (`/shared/:code`) — read-only, global route, no org context in URL
 *
 * The editor EJS template receives `map` (or `null`), `readOnly` flag, and
 * org config data via `res.locals`. The orchestrator JS picks these up from
 * `window.__INITIAL_DATA__`, `window.__READ_ONLY__`, etc.
 *
 * @module modules/map/map.controller
 * @requires {@link module:modules/map/map.service} - Map data access
 * @requires {@link module:config/db} - Direct Prisma access for shared map org lookup
 */
import { Request, Response } from 'express';
import { prisma } from '../../config/db.js';
import env from '../../config/env.js';
import { resolveOrgUser } from '../../middleware/organization.js';
import { parseOrgConfig } from '../organization/organization.service.js';
import { getFeedbackEmail } from '../feedback/feedback.service.js';
import * as MapService from './map.service.js';

/**
 * Populate `res.locals` with the organization context of a shared map.
 *
 * The `/shared/:code` routes are global: they are registered directly on the
 * app, outside the `/:orgSlug` router, so neither `resolveOrganization` nor
 * `attachOrgUser` runs for them. This helper does both jobs from the map's own
 * `organizationId` — org config for correct rendering, and the authenticated
 * user so a visitor who is already logged in for that org is not rendered as
 * anonymous (which would force a pointless second login before saving).
 *
 * @param req - Express Request, for the session
 * @param res - Express Response. Sets `organization`, `orgSlug`, `orgConfig`, `user`.
 * @param organizationId - Organization UUID that owns the shared map
 */
async function applySharedMapOrgContext(
  req: Request,
  res: Response,
  organizationId: string,
): Promise<void> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { id: true, slug: true, name: true, isDefault: true, config: true },
  });

  if (!org) return;

  res.locals.organization = org;
  res.locals.orgSlug = org.slug;
  res.locals.orgConfig = parseOrgConfig(org.config);
  res.locals.user = await resolveOrgUser(req.session, org.id);
}

/**
 * Whether the feedback button and modal should be rendered.
 *
 * Feedback is only offered when an admin configured a destination address on
 * the default organization. The lookup hits the org cache, so this costs no
 * query on most renders and picks up a change right after an admin save.
 *
 * @returns `true` when a feedback address is configured
 */
async function isFeedbackEnabled(): Promise<boolean> {
  return (await getFeedbackEmail()) !== null;
}

/**
 * Render the editor for a new blank map.
 *
 * Accessible to all users (no auth required). Passes `map: null` to the
 * editor template, which causes the orchestrator to mount a blank canvas.
 *
 * @route GET /:orgSlug/maps/new
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `map/editor.ejs` with `map: null`.
 */
export const newEditor = async (_req: Request, res: Response) => {
  res.render('map/editor', {
    title: 'New Map',
    map: null,
    feedbackEnabled: await isFeedbackEnabled(),
  });
};

/**
 * Render the editor for an existing map.
 *
 * Verifies three conditions before rendering:
 * 1. The map exists in the database
 * 2. The map belongs to the current organization
 * 3. The user is the owner OR has ADMIN role
 *
 * @route GET /:orgSlug/maps/:id/edit
 * @authentication Required — redirects to login via `requireAuth` middleware.
 * @authorization Owner or ADMIN role required.
 * @param req - Express Request with `req.params.id` (map UUID)
 * @param res - Express Response. Renders `map/editor.ejs` or error page.
 */
export const editMap = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const map = await MapService.getMapById(id);
  const user = res.locals.user;

  // Non-owners also get a 404 to avoid confirming the map exists
  if (
    !map ||
    map.organizationId !== res.locals.organization!.id ||
    (map.ownerId !== user?.id && user?.role !== 'ADMIN')
  ) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'This map does not exist.',
      status: 404,
    });
    return;
  }

  res.render('map/editor', {
    title: map.title,
    map,
    feedbackEnabled: await isFeedbackEnabled(),
  });
};

/**
 * Render a shared map in read-only mode.
 *
 * This is a GLOBAL route (`/shared/:code`) — it has no org context in the URL.
 * Instead, {@link applySharedMapOrgContext} derives that context from the map
 * itself: org config for correct rendering (custom colors, branding) plus the
 * visitor's session for that org.
 *
 * Sets `res.locals.readOnly = true` which:
 * - Hides save/share buttons in the editor UI
 * - Prevents the orchestrator from attaching save handlers
 *
 * @route GET /shared/:code
 * @authentication None — public access.
 * @param req - Express Request with `req.params.code` (share code)
 * @param res - Express Response. Renders `map/editor.ejs` with `readOnly: true`.
 */
export const viewSharedMap = async (req: Request, res: Response) => {
  const shareCode = req.params.code as string;
  const map = await MapService.getMapByShareCode(shareCode);

  if (!map) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'This shared map does not exist or is no longer public.',
      status: 404,
    });
    return;
  }

  await applySharedMapOrgContext(req, res, map.organizationId);

  const shareUrl = `${env.APP_URL}/shared/${shareCode}`;
  res.render('map/editor', {
    title: map.title,
    map,
    readOnly: true,
    copyUrl: `/shared/${shareCode}/copy`,
    seo: {
      description: map.description || `${map.title} — a metro map created with MetroMap Studio`,
      url: shareUrl,
      image: map.thumbnail ? `${shareUrl}/thumbnail.png` : null,
    },
  });
};

/**
 * Render the editor with a copy of a shared map as the starting point.
 *
 * Global route, same public-map lookup as {@link viewSharedMap}, but renders
 * the editor in normal edit mode: `copyMode: true` makes the footer omit
 * `__MAP_ID__`, so the first save POSTs a brand-new map owned by whoever is
 * logged in at that moment. The original shared map is never touched.
 *
 * The page runs under the shared map's organization, so the copy renders with
 * the exact same org config and a visitor already logged in for that org stays
 * logged in — only anonymous visitors get the login modal when saving.
 *
 * @route GET /shared/:code/copy
 * @authentication None — auth is only required when saving the copy.
 * @param req - Express Request with `req.params.code` (share code)
 * @param res - Express Response. Renders `map/editor.ejs` with `copyMode: true`.
 */
export const copySharedMap = async (req: Request, res: Response) => {
  const shareCode = req.params.code as string;
  const map = await MapService.getMapByShareCode(shareCode);

  if (!map) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'This shared map does not exist or is no longer public.',
      status: 404,
    });
    return;
  }

  await applySharedMapOrgContext(req, res, map.organizationId);

  res.render('map/editor', {
    title: `Kopie van ${map.title}`,
    map,
    copyMode: true,
    feedbackEnabled: await isFeedbackEnabled(),
  });
};

/**
 * Serve a shared map's thumbnail as a PNG image.
 *
 * Used as `og:image` for social sharing previews. Converts the base64-encoded
 * data URL thumbnail stored in the database to a binary PNG response.
 *
 * @route GET /shared/:code/thumbnail.png
 * @authentication None — public access.
 * @param req - Express Request with `req.params.code` (share code)
 * @param res - Express Response. Sends PNG binary or 404.
 */
export const sharedMapThumbnail = async (req: Request, res: Response) => {
  const map = await MapService.getMapByShareCode(req.params.code as string);

  if (!map?.thumbnail) {
    res.status(404).send('');
    return;
  }

  const base64Data = map.thumbnail.replace(/^data:image\/png;base64,/, '');
  const buffer = Buffer.from(base64Data, 'base64');

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buffer);
};
