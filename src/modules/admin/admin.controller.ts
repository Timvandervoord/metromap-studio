/**
 * @fileoverview Admin panel controllers — page rendering and form handlers.
 *
 * Provides controllers for the super admin panel at `/admin`. All routes
 * are protected by `requireGlobalAdmin` middleware (ADMIN role required).
 *
 * Organization management uses the PRG (Post-Redirect-Get) pattern:
 * form submissions redirect on success, re-render on validation failure.
 *
 * The `hasCustomCanvas` config flag is automatically managed: when SVG content
 * is uploaded, the flag is set to `true`; when removed, the flag is deleted.
 * This flag is read by the legacy engine to determine canvas loading behavior.
 *
 * @module modules/admin/admin.controller
 * @requires {@link module:modules/admin/admin.service} - Cross-org data access
 * @requires {@link module:modules/organization/organization.service} - Org CRUD operations
 */
import { Request, Response } from 'express';
import { z } from 'zod';
import * as AdminService from './admin.service.js';
import * as OrgService from '../organization/organization.service.js';
import * as ReleaseNoteService from './release-note.service.js';
import { sanitizeSvg } from '../../utils/sanitize-svg.js';

/** Maximum SVG content size in characters (1 MB). */
const MAX_SVG_SIZE = 1_000_000;

/**
 * Config form field: must be empty (= empty config) or parse as a JSON object.
 * Malformed input re-renders the form with a validation error instead of
 * crashing in `setCanvasFlag`'s JSON handling (bug B05).
 */
const orgConfigField = z.string().max(50_000).refine((val) => {
  if (val.trim() === '') return true;
  try {
    const parsed = JSON.parse(val);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
  } catch { return false; }
}, 'Config must be a valid JSON object');

/**
 * Zod schema for creating a new organization.
 *
 * @property slug - URL-safe slug: lowercase alphanumeric + hyphens, 2-50 chars.
 * @property name - Display name, 1-200 chars.
 * @property config - JSON string of frontend config overrides, max 50 KB. Default: `"{}"`.
 * @property defaultCanvasSvg - Optional SVG content for org-specific default canvas, max 500 KB.
 */
const createOrgSchema = z.object({
  slug: z.string().min(2).max(50).regex(
    /^[a-z0-9][a-z0-9-]*[a-z0-9]$/,
    'Slug must be lowercase alphanumeric with optional hyphens, min 2 chars',
  ),
  name: z.string().min(1).max(200),
  config: orgConfigField.optional().default('{}'),
  defaultCanvasSvg: z.string().max(MAX_SVG_SIZE).optional(),
}).strip();

/**
 * Zod schema for updating an existing organization.
 *
 * `config` has NO default here: an omitted field falls back to the org's
 * stored config in `updateOrganization` instead of silently wiping it (bug B05).
 *
 * @property name - Updated display name.
 * @property config - Updated JSON config string. Omitted = keep current config.
 * @property defaultCanvasSvg - New SVG content (replaces existing).
 * @property removeCanvas - Set to `"on"` (checkbox) to remove the custom canvas.
 */
const updateOrgSchema = z.object({
  name: z.string().min(1).max(200),
  config: orgConfigField.optional(),
  defaultCanvasSvg: z.string().max(MAX_SVG_SIZE).optional(),
  removeCanvas: z.string().optional(),
}).strip();

/**
 * Validate the `feedbackEmail` config key.
 *
 * The address is global to the installation and therefore only meaningful on
 * the default organization — storing it elsewhere would silently do nothing.
 * Both rules produce a form error rather than a 500, matching the B05 fix.
 *
 * @param configJson - The raw config JSON string being saved
 * @param isDefaultOrg - Whether the organization being saved is the default one
 * @returns An error message, or `null` when the config is acceptable
 */
function validateFeedbackEmail(configJson: string, isDefaultOrg: boolean): string | null {
  const value = OrgService.parseOrgConfig(configJson).feedbackEmail;
  if (value === undefined) return null;

  if (!isDefaultOrg) {
    return 'Feedback email can only be set on the default organization.';
  }
  if (!z.email().safeParse(value).success) {
    return 'Feedback email must be a valid email address.';
  }
  return null;
}

/**
 * Validate the optional `allowedEmailDomains` config key.
 *
 * Absent or empty = open organization (the default). When present it must be
 * a list of bare domain names. A typo must be a form error and not be dropped
 * silently: a list whose entries are all invalid would read back as empty,
 * leaving the organization open while the admin believes it is restricted.
 *
 * @param configJson - The raw config JSON string being saved
 * @returns An error message, or `null` when the config is acceptable
 */
function validateAllowedEmailDomains(configJson: string): string | null {
  const value = OrgService.parseOrgConfig(configJson)[OrgService.ALLOWED_EMAIL_DOMAINS_KEY];
  if (value === undefined) return null;

  if (!Array.isArray(value)) {
    return 'Allowed email domains must be a list of domain names.';
  }
  const invalid = value.filter(
    (d) => typeof d !== 'string' || !OrgService.EMAIL_DOMAIN_PATTERN.test(d.trim().toLowerCase().replace(/^@/, '')),
  );
  if (invalid.length > 0) {
    return `Not a valid email domain: ${invalid.map(String).join(', ')}. Use e.g. "school.example".`;
  }
  return null;
}

/**
 * Auto-manage the `hasCustomCanvas` flag in the org config JSON.
 *
 * Uses the tolerant `parseOrgConfig` so malformed JSON already stored in the
 * database (e.g. written via the API) cannot crash the form handler.
 *
 * @param configJson - The raw config JSON string
 * @param hasCanvas - Whether the org has a custom canvas
 * @returns Updated config JSON string
 */
function setCanvasFlag(configJson: string, hasCanvas: boolean): string {
  const config = OrgService.parseOrgConfig(configJson);
  if (hasCanvas) {
    config.hasCustomCanvas = true;
  } else {
    delete config.hasCustomCanvas;
  }
  return JSON.stringify(config);
}

/**
 * Render the users list page.
 *
 * @route GET /admin/users
 * @authorization Super admin (ADMIN role) required.
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `admin/users.ejs`.
 */
export const showUsers = async (_req: Request, res: Response) => {
  const users = await AdminService.listUsers();
  res.render('admin/users', { title: 'Users', users, activeTab: 'users' });
};

/**
 * Render the organizations list page.
 *
 * @route GET /admin/organizations
 * @authorization Super admin (ADMIN role) required.
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `admin/organizations.ejs`.
 */
export const showOrganizations = async (_req: Request, res: Response) => {
  const organizations = await AdminService.listOrganizations();
  res.render('admin/organizations', { title: 'Organizations', organizations, activeTab: 'organizations' });
};

/**
 * Render the new organization form.
 *
 * @route GET /admin/organizations/new
 * @authorization Super admin (ADMIN role) required.
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `admin/organization-form.ejs` with `organization: null`.
 */
export const showNewOrganizationForm = async (_req: Request, res: Response) => {
  res.render('admin/organization-form', {
    title: 'New Organization',
    organization: null,
    activeTab: 'organizations',
    error: null,
  });
};

/**
 * Render the edit organization form.
 *
 * @route GET /admin/organizations/:id/edit
 * @authorization Super admin (ADMIN role) required.
 * @param req - Express Request with `req.params.id` (organization UUID)
 * @param res - Express Response. Renders `admin/organization-form.ejs` or 404 error.
 */
export const showEditOrganizationForm = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const organization = await AdminService.getOrganizationById(id);

  if (!organization) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'Organization not found.',
      status: 404,
    });
    return;
  }

  res.render('admin/organization-form', {
    title: `Edit ${organization.name}`,
    organization,
    activeTab: 'organizations',
    error: null,
  });
};

/**
 * Handle create organization form submission (PRG pattern).
 *
 * Validates input, checks for reserved slugs, auto-manages the `hasCustomCanvas`
 * config flag, creates the organization, and redirects to the list with a flash message.
 *
 * @route POST /admin/organizations
 * @authorization Super admin (ADMIN role) required.
 * @param req - Express Request with organization form data in `req.body`
 * @param res - Express Response. Redirects to `/admin/organizations` or re-renders form with error.
 */
export const createOrganization = async (req: Request, res: Response) => {
  const result = createOrgSchema.safeParse(req.body);
  if (!result.success) {
    res.render('admin/organization-form', {
      title: 'New Organization',
      organization: null,
      activeTab: 'organizations',
      error: result.error.issues[0].message,
      formData: req.body as Record<string, string>,
    });
    return;
  }

  // A newly created organization is never the default one
  const configError = validateFeedbackEmail(result.data.config, false)
    ?? validateAllowedEmailDomains(result.data.config);
  if (configError) {
    res.render('admin/organization-form', {
      title: 'New Organization',
      organization: null,
      activeTab: 'organizations',
      error: configError,
      formData: req.body as Record<string, string>,
    });
    return;
  }

  if (OrgService.RESERVED_SLUGS.has(result.data.slug)) {
    res.render('admin/organization-form', {
      title: 'New Organization',
      organization: null,
      activeTab: 'organizations',
      error: `Slug "${result.data.slug}" is reserved.`,
      formData: req.body as Record<string, string>,
    });
    return;
  }

  // Sanitise uploaded SVG to prevent stored XSS
  const cleanSvg = result.data.defaultCanvasSvg
    ? sanitizeSvg(result.data.defaultCanvasSvg)
    : undefined;

  // Auto-manage hasCustomCanvas flag in config
  const hasCanvas = !!cleanSvg;
  const config = setCanvasFlag(result.data.config, hasCanvas);

  await OrgService.createOrganization({
    slug: result.data.slug,
    name: result.data.name,
    config,
    defaultCanvasSvg: cleanSvg,
  });

  res.locals.setFlash?.('success', `Organization "${result.data.name}" created.`);
  req.session.save(() => {
    res.redirect('/admin/organizations');
  });
};

/**
 * Handle update organization form submission (PRG pattern).
 *
 * Handles three canvas scenarios:
 * 1. `removeCanvas === "on"` → set `defaultCanvasSvg` to `null`
 * 2. New SVG uploaded → replace existing canvas
 * 3. No change → keep existing canvas as-is
 *
 * Auto-manages the `hasCustomCanvas` flag in the config JSON accordingly.
 *
 * @route POST /admin/organizations/:id
 * @authorization Super admin (ADMIN role) required.
 * @param req - Express Request with `req.params.id` and form data in `req.body`
 * @param res - Express Response. Redirects to `/admin/organizations` or re-renders form with error.
 */
export const updateOrganization = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const organization = await AdminService.getOrganizationById(id);

  if (!organization) {
    res.status(404).render('error', {
      title: 'Not Found',
      message: 'Organization not found.',
      status: 404,
    });
    return;
  }

  const result = updateOrgSchema.safeParse(req.body);
  if (!result.success) {
    res.render('admin/organization-form', {
      title: `Edit ${organization.name}`,
      organization,
      activeTab: 'organizations',
      error: result.error.issues[0].message,
    });
    return;
  }

  const configError = validateFeedbackEmail(
    result.data.config ?? organization.config,
    organization.isDefault,
  ) ?? validateAllowedEmailDomains(result.data.config ?? organization.config);
  if (configError) {
    res.render('admin/organization-form', {
      title: `Edit ${organization.name}`,
      organization,
      activeTab: 'organizations',
      error: configError,
    });
    return;
  }

  // Determine canvas state — sanitise uploaded SVG to prevent stored XSS
  const removeCanvas = result.data.removeCanvas === 'on';
  const newSvg = result.data.defaultCanvasSvg
    ? sanitizeSvg(result.data.defaultCanvasSvg)
    : null;
  const hasCanvas = !removeCanvas && (!!newSvg || !!organization.defaultCanvasSvg);

  // Auto-manage hasCustomCanvas flag in config
  const config = setCanvasFlag(result.data.config ?? organization.config, hasCanvas);

  const updateData: {
    name?: string;
    config: string;
    defaultCanvasSvg?: string | null;
  } = {
    name: result.data.name,
    config,
  };

  if (removeCanvas) {
    updateData.defaultCanvasSvg = null;
  } else if (newSvg) {
    updateData.defaultCanvasSvg = newSvg;
  }

  await OrgService.updateOrganization(id, updateData);
  res.locals.setFlash?.('success', `Organization "${result.data.name}" updated.`);
  req.session.save(() => {
    res.redirect('/admin/organizations');
  });
};

/**
 * Render the maps list page.
 *
 * @route GET /admin/maps
 * @authorization Super admin (ADMIN role) required.
 * @param _req - Express Request (unused)
 * @param res - Express Response. Renders `admin/maps.ejs`.
 */
export const showMaps = async (_req: Request, res: Response) => {
  const maps = await AdminService.listMaps();
  res.render('admin/maps', { title: 'Maps', maps, activeTab: 'maps' });
};

// ────────────────────────────────────────────────────────────────
// Release Notes
// ────────────────────────────────────────────────────────────────

const releaseNoteSchema = z.object({
  version: z.string().min(1).max(50),
  date: z.string().refine(val => !isNaN(Date.parse(val)), 'Invalid date'),
  items: z.string().max(50_000).refine(val => {
    try {
      const arr = JSON.parse(val);
      return Array.isArray(arr) && arr.every((item: Record<string, unknown>) =>
        typeof item.type === 'string' &&
        ['new', 'fix', 'improvement'].includes(item.type) &&
        typeof item.text === 'string'
      );
    } catch { return false; }
  }, 'Items must be a JSON array of {type: "new"|"fix"|"improvement", text: string}'),
}).strip();

/** GET /admin/release-notes → list */
export const showReleaseNotes = async (_req: Request, res: Response) => {
  const releaseNotes = await ReleaseNoteService.listReleaseNotes();
  res.render('admin/release-notes', { title: 'Release Notes', releaseNotes, activeTab: 'release-notes' });
};

/** GET /admin/release-notes/new → empty form */
export const showNewReleaseNoteForm = async (_req: Request, res: Response) => {
  res.render('admin/release-note-form', {
    title: 'New Release Note',
    releaseNote: null,
    activeTab: 'release-notes',
    error: null,
  });
};

/** GET /admin/release-notes/:id/edit → prefilled form */
export const showEditReleaseNoteForm = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const releaseNote = await ReleaseNoteService.getReleaseNoteById(id);

  if (!releaseNote) {
    res.status(404).render('error', { title: 'Not Found', message: 'Release note not found.', status: 404 });
    return;
  }

  res.render('admin/release-note-form', {
    title: `Edit v${releaseNote.version}`,
    releaseNote,
    activeTab: 'release-notes',
    error: null,
  });
};

/** POST /admin/release-notes → create (PRG) */
export const createReleaseNote = async (req: Request, res: Response) => {
  const result = releaseNoteSchema.safeParse(req.body);
  if (!result.success) {
    res.render('admin/release-note-form', {
      title: 'New Release Note',
      releaseNote: null,
      activeTab: 'release-notes',
      error: result.error.issues[0].message,
      formData: req.body as Record<string, string>,
    });
    return;
  }

  await ReleaseNoteService.createReleaseNote({
    version: result.data.version,
    date: new Date(result.data.date),
    items: result.data.items,
  });

  res.locals.setFlash?.('success', `Release note v${result.data.version} created.`);
  req.session.save(() => res.redirect('/admin/release-notes'));
};

/** POST /admin/release-notes/:id → update (PRG) */
export const updateReleaseNote = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const releaseNote = await ReleaseNoteService.getReleaseNoteById(id);

  if (!releaseNote) {
    res.status(404).render('error', { title: 'Not Found', message: 'Release note not found.', status: 404 });
    return;
  }

  const result = releaseNoteSchema.safeParse(req.body);
  if (!result.success) {
    res.render('admin/release-note-form', {
      title: `Edit v${releaseNote.version}`,
      releaseNote,
      activeTab: 'release-notes',
      error: result.error.issues[0].message,
    });
    return;
  }

  await ReleaseNoteService.updateReleaseNote(id, {
    version: result.data.version,
    date: new Date(result.data.date),
    items: result.data.items,
  });

  res.locals.setFlash?.('success', `Release note v${result.data.version} updated.`);
  req.session.save(() => res.redirect('/admin/release-notes'));
};
