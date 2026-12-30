/**
 * @fileoverview Organization admin API routes — global CRUD for organizations.
 *
 * Mounted globally at `/api/organizations` in `app.ts` (not org-scoped).
 * All routes require super admin access via `requireGlobalAdminApi` middleware.
 *
 * @module modules/organization/organization.api.routes
 * @requires {@link module:middleware/admin} - Global admin authentication
 * @requires {@link module:modules/organization/organization.service} - Org CRUD operations
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { requireGlobalAdminApi } from '../../middleware/admin.js';
import * as OrgService from './organization.service.js';

export const orgApiRoutes = Router();

// All routes require global ADMIN role
orgApiRoutes.use(requireGlobalAdminApi);

/**
 * Zod schema for creating a new organization via API.
 *
 * @property slug - URL-safe slug: lowercase alphanumeric + hyphens, 2-50 chars.
 * @property name - Display name, 1-200 chars.
 * @property config - Optional JSON config overrides, max 50 KB. Default: `"{}"`.
 */
const createOrgSchema = z.object({
  slug: z.string().min(2).max(50).regex(
    /^[a-z0-9][a-z0-9-]*[a-z0-9]$/,
    'Slug must be lowercase alphanumeric with optional hyphens, min 2 chars',
  ),
  name: z.string().min(1).max(200),
  config: z.string().max(50_000).optional().default('{}'),
}).strict();

/**
 * Zod schema for updating an organization via API.
 *
 * @property name - Updated display name (optional).
 * @property config - Updated JSON config overrides (optional).
 */
const updateOrgSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  config: z.string().max(50_000).optional(),
}).strict();

/**
 * List all organizations.
 *
 * @route GET /api/organizations
 * @authorization Super admin (ADMIN role) required.
 * @returns {Array} Organizations without config (for list display).
 */
orgApiRoutes.get('/', async (_req: Request, res: Response) => {
  const orgs = await OrgService.listOrganizations();
  res.json(orgs);
});

/**
 * Create a new organization.
 *
 * @route POST /api/organizations
 * @authorization Super admin (ADMIN role) required.
 * @returns {201} The created organization.
 * @returns {400} Invalid data or reserved slug.
 */
orgApiRoutes.post('/', async (req: Request, res: Response) => {
  const result = createOrgSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'Invalid data' });
    return;
  }

  if (OrgService.RESERVED_SLUGS.has(result.data.slug)) {
    res.status(400).json({ error: `Slug "${result.data.slug}" is reserved` });
    return;
  }

  try {
    const org = await OrgService.createOrganization(result.data);
    res.status(201).json(org);
  } catch (err: unknown) {
    if (err instanceof Object && 'code' in err && err.code === 'P2002') {
      res.status(409).json({ error: `Slug "${result.data.slug}" already exists` });
      return;
    }
    throw err;
  }
});

/**
 * Update an organization.
 *
 * @route PUT /api/organizations/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {200} The updated organization.
 * @returns {400} Invalid data.
 */
orgApiRoutes.put('/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const result = updateOrgSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: 'Invalid data' });
    return;
  }

  const org = await OrgService.updateOrganization(id, result.data);
  res.json(org);
});

/**
 * Delete an organization.
 *
 * Cannot delete the default organization (will throw an error).
 *
 * @route DELETE /api/organizations/:id
 * @authorization Super admin (ADMIN role) required.
 * @returns {204} No content on success.
 * @throws {Error} If attempting to delete the default organization.
 */
orgApiRoutes.delete('/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  try {
    await OrgService.deleteOrganization(id);
    res.status(204).end();
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'Cannot delete the default organization') {
      res.status(400).json({ error: err.message });
      return;
    }
    throw err;
  }
});
