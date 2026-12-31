/**
 * @fileoverview MapProject API routes — RESTful JSON API for CRUD operations.
 *
 * Mounted under `/:orgSlug/api/maps/` via the org-scoped router in `app.ts`.
 * All routes require authentication (`requireAuth` applied as router-level middleware).
 *
 * Authorization pattern (consistent across all CRUD endpoints):
 * ```
 * if (map.ownerId !== user?.id && user?.role !== 'ADMIN') → 404
 * ```
 *
 * Size limits (security finding F03):
 * - `content`: max 25 MB (JSON blob from the legacy engine, raised for embedded images)
 * - `thumbnail`: max 200 KB (base64 PNG data URL)
 *
 * Per-user map limit: default 250, configurable per org via `orgConfig.maxMapsPerUser`.
 * Per-user storage quota: default 3 GB over all of a user's maps (every org),
 * configurable per org via `orgConfig.storageQuotaMB`. Only saves that GROW a
 * user's storage are refused, so lowering the quota never blocks editing.
 *
 * @module modules/map/map.api.routes
 * @requires {@link module:middleware/auth} - Authentication middleware
 * @requires {@link module:modules/map/map.service} - Map data access
 */
import express, { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import * as MapService from './map.service.js';

/** Router with `mergeParams` to access `:orgSlug` from parent router. */
export const mapApiRoutes = Router({ mergeParams: true });

// All API routes require authentication
mapApiRoutes.use(requireAuth);

// The only large JSON bodies in the app. app.ts skips its 100 KB parser for
// this path so the body is parsed here — after requireAuth, never for anonymous
// callers. 30 MB leaves headroom for the 25 MB content plus thumbnail and keys.
mapApiRoutes.use(express.json({ limit: '30mb' }));

/** Maximum map content (JSON) size in characters — 25 MB (raised for embedded images). */
const MAX_CONTENT_SIZE = 25_000_000;
/** Maximum thumbnail (base64 PNG) size in characters — ~150 KB (security finding F03). */
const MAX_THUMBNAIL_SIZE = 200_000;

/** Default per-user storage quota in MB (3 GB). */
export const DEFAULT_STORAGE_QUOTA_MB = 3 * 1024;

/**
 * Storage quota for this organization, in bytes.
 * @param orgConfig - Parsed org config (`res.locals.orgConfig`)
 * @returns Quota in bytes (`storageQuotaMB`, else {@link DEFAULT_STORAGE_QUOTA_MB})
 */
function storageQuotaBytes(orgConfig: Record<string, unknown> | undefined): number {
  const mb = orgConfig?.storageQuotaMB;
  const quotaMB = typeof mb === 'number' && mb > 0 ? mb : DEFAULT_STORAGE_QUOTA_MB;
  return quotaMB * 1024 * 1024;
}

/**
 * Stored size of a map's content plus thumbnail.
 * @param content - Map JSON
 * @param thumbnail - Thumbnail data URL, if any
 * @returns Size in bytes
 */
function mapBytes(content: string, thumbnail?: string | null): number {
  return Buffer.byteLength(content, 'utf8') + (thumbnail ? Buffer.byteLength(thumbnail, 'utf8') : 0);
}

/**
 * Error text for a refused save.
 * @param quota - Quota in bytes
 * @returns Response body telling the user how to get space back; the editor translates `code`
 */
function quotaError(quota: number) {
  const gb = quota / 1024 ** 3;
  const size = gb >= 1 ? `${Number(gb.toFixed(1))} GB` : `${Math.round(quota / 1024 ** 2)} MB`;
  return {
    error: `Storage quota reached (${size}). Delete maps or remove large images, then try again.`,
    code: 'storage_quota',
    params: { size },
  };
}

/**
 * Response body for map data the schema refuses.
 *
 * @param error - The validation error
 * @returns English text; with a code when the content is over the limit, so the editor can say what to do
 */
function invalidMapError(error: z.ZodError) {
  const isTooLarge = error.issues.some((issue) => issue.code === 'too_big' && issue.path[0] === 'content');
  return { error: 'Invalid data', ...(isTooLarge && { code: 'too_large' }) };
}

/**
 * Zod refinement that validates a string as a JSON object.
 *
 * Rejects arrays, null, primitives, and malformed JSON.
 * Applied to the `content` field to prevent storing non-object data
 * that could crash the legacy engine on load.
 *
 * @see Security finding F07 — No JSON structure validation on map content
 */
const jsonObjectString = z.string().min(1).max(MAX_CONTENT_SIZE).refine((val) => {
  try {
    const parsed = JSON.parse(val);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
  } catch { return false; }
}, { message: 'Content must be a valid JSON object' });

/**
 * Zod schema for creating a new map.
 *
 * @property title - Map title, 1-200 chars. Default: `"Untitled Map"`.
 * @property description - Map description, max 1000 chars. Default: `""`.
 * @property content - JSON string of map data from the legacy engine. Max 25 MB.
 * @property thumbnail - Optional base64 PNG data URL. Max 200 KB.
 */
const createMapSchema = z.object({
  title: z.string().min(1).max(200).default('Untitled Map'),
  description: z.string().max(1000).optional().default(''),
  content: jsonObjectString,
  thumbnail: z.string().max(MAX_THUMBNAIL_SIZE).optional(),
}).strict();

/**
 * Zod schema for updating an existing map.
 *
 * All fields are optional — only provided fields are updated.
 *
 * @property title - Updated title.
 * @property description - Updated description.
 * @property content - Updated JSON content.
 * @property isPublic - Toggle public visibility.
 * @property thumbnail - Updated thumbnail.
 */
const updateMapSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(1000).optional(),
  content: jsonObjectString.optional(),
  isPublic: z.boolean().optional(),
  thumbnail: z.string().max(MAX_THUMBNAIL_SIZE).optional(),
}).strict();

/**
 * Load a map by ID, verify org scope, and check ownership/admin authorization.
 *
 * Sends 404 JSON if the map doesn't exist, belongs to a different org, or the
 * user is neither the owner nor an admin (404 avoids confirming the map exists).
 *
 * @param req - Express Request with `req.params.id`
 * @param res - Express Response
 * @returns The map if authorized, or `null` if an error response was sent
 */
/**
 * Check whether an error is Prisma P2025 (record to update/delete not found).
 *
 * Occurs when the map is deleted between `loadAuthorizedMap` and the mutating
 * Prisma call (double-click delete, multi-tab save/delete race — bug B04).
 *
 * @param err - The caught error
 * @returns `true` if the error is a Prisma "record not found" error
 */
function isRecordGone(err: unknown): boolean {
  return err instanceof Object && 'code' in err && err.code === 'P2025';
}

async function loadAuthorizedMap(req: Request, res: Response) {
  const id = req.params.id as string;
  const map = await MapService.getMapById(id);
  const user = res.locals.user;

  if (
    !map ||
    map.organizationId !== res.locals.organization!.id ||
    (map.ownerId !== user?.id && user?.role !== 'ADMIN')
  ) {
    res.status(404).json({ error: 'Map not found', code: 'map_not_found' });
    return null;
  }

  return map;
}

/**
 * List the current user's maps within this organization.
 *
 * @route GET /:orgSlug/api/maps
 * @authentication Required.
 * @returns {Array} Maps without content (for dashboard grid).
 */
mapApiRoutes.get('/', async (req: Request, res: Response) => {
  const orgId = res.locals.organization!.id;
  const userId = req.session.orgAuth![orgId];
  const maps = await MapService.getUserMaps(userId, orgId);
  res.json(maps);
});

/**
 * Create a new map within this organization.
 *
 * Enforces per-user map limit (default 250, configurable via `orgConfig.maxMapsPerUser`).
 *
 * @route POST /:orgSlug/api/maps
 * @authentication Required.
 * @returns {201} The created map with generated ID.
 * @returns {400} Invalid data (Zod validation failure).
 * @returns {403} Map limit or storage quota reached.
 */
mapApiRoutes.post('/', async (req: Request, res: Response) => {
  const result = createMapSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json(invalidMapError(result.error));
    return;
  }

  const orgId = res.locals.organization!.id;
  const userId = req.session.orgAuth![orgId];

  // Enforce per-user map limit (default 250, configurable per org)
  const orgConfig = res.locals.orgConfig as Record<string, unknown> | undefined;
  const maxMaps = typeof orgConfig?.maxMapsPerUser === 'number' ? orgConfig.maxMapsPerUser : 250;
  const currentCount = await MapService.getUserMapCount(userId, orgId);
  if (currentCount >= maxMaps) {
    res.status(403).json({
      error: `Map limit reached (${maxMaps}). Delete existing maps or contact your administrator.`,
      code: 'map_limit',
      params: { max: maxMaps },
    });
    return;
  }

  const quota = storageQuotaBytes(orgConfig);
  const used = await MapService.getUserStorageBytes(userId);
  if (used + mapBytes(result.data.content, result.data.thumbnail) > quota) {
    res.status(403).json(quotaError(quota));
    return;
  }

  const map = await MapService.createMap(
    userId,
    orgId,
    result.data.title,
    result.data.content,
    result.data.description,
    result.data.thumbnail,
  );
  res.status(201).json(map);
});

/**
 * Get a single map including content.
 *
 * @route GET /:orgSlug/api/maps/:id
 * @authentication Required.
 * @authorization Owner or ADMIN.
 * @returns {200} The full map including content.
 * @returns {404} Map not found, wrong organization, or access denied (owner/admin only).
 */
mapApiRoutes.get('/:id', async (req: Request, res: Response) => {
  const map = await loadAuthorizedMap(req, res);
  if (!map) return;
  res.json(map);
});

/**
 * Update an existing map.
 *
 * @route PUT /:orgSlug/api/maps/:id
 * @authentication Required.
 * @authorization Owner or ADMIN.
 * @returns {200} The updated map.
 * @returns {400} Invalid data.
 * @returns {403} Storage quota reached (only when the save would grow the owner's storage).
 * @returns {404} Map not found, wrong organization, or access denied (owner/admin only).
 */
mapApiRoutes.put('/:id', async (req: Request, res: Response) => {
  const map = await loadAuthorizedMap(req, res);
  if (!map) return;

  const result = updateMapSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json(invalidMapError(result.error));
    return;
  }

  // Quota counts against the map's OWNER (an admin may be the one saving)
  if (result.data.content !== undefined || result.data.thumbnail !== undefined) {
    const before = mapBytes(map.content, map.thumbnail);
    const after = mapBytes(result.data.content ?? map.content, result.data.thumbnail ?? map.thumbnail);
    if (after > before) {
      const quota = storageQuotaBytes(res.locals.orgConfig);
      const others = await MapService.getUserStorageBytes(map.ownerId, map.id);
      if (others + after > quota) {
        res.status(403).json(quotaError(quota));
        return;
      }
    }
  }

  try {
    const updated = await MapService.updateMap(map.id, result.data);
    res.json(updated);
  } catch (err) {
    if (!isRecordGone(err)) throw err;
    res.status(404).json({ error: 'Map not found', code: 'map_not_found' });
  }
});

/**
 * Delete a map.
 *
 * @route DELETE /:orgSlug/api/maps/:id
 * @authentication Required.
 * @authorization Owner or ADMIN.
 * @returns {204} No content on success.
 * @returns {404} Map not found, wrong organization, or access denied (owner/admin only).
 */
mapApiRoutes.delete('/:id', async (req: Request, res: Response) => {
  const map = await loadAuthorizedMap(req, res);
  if (!map) return;

  try {
    await MapService.deleteMap(map.id);
  } catch (err) {
    if (!isRecordGone(err)) throw err;
    // Already deleted concurrently — the desired end state, treat as success
  }
  res.status(204).end();
});

/**
 * Generate a share code for a map, making it publicly accessible.
 *
 * The share link is global: `/shared/:code` (no org prefix needed).
 * If the map already has a share code, a new one is generated (replacing the old).
 *
 * @route POST /:orgSlug/api/maps/:id/share
 * @authentication Required.
 * @authorization Owner or ADMIN.
 * @returns {200} `{ shareCode: string }` — the generated share code.
 * @returns {404} Map not found, wrong organization, or access denied (owner/admin only).
 */
mapApiRoutes.post('/:id/share', async (req: Request, res: Response) => {
  const map = await loadAuthorizedMap(req, res);
  if (!map) return;

  try {
    const updated = await MapService.generateShareCode(map.id);
    res.json({ shareCode: updated.shareCode });
  } catch (err) {
    if (!isRecordGone(err)) throw err;
    res.status(404).json({ error: 'Map not found', code: 'map_not_found' });
  }
});
