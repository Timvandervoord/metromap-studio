/**
 * @fileoverview Organization service — CRUD operations and in-memory caching.
 *
 * Organizations are the multi-tenancy unit in MetroMap Studio. Each org has:
 * - A unique URL slug (e.g. `"my-school"`, `"my-lab"`, `"public"`)
 * - A JSON config string for frontend overrides (colors, branding)
 * - An optional default canvas SVG for org-specific map templates
 * - Members (users) and maps scoped to the organization
 *
 * The `resolveOrganization` middleware calls `getOrganizationBySlug()` on every
 * org-scoped request. To avoid hitting the database on every request, results
 * are cached in-memory with a 5-minute TTL. Cache is invalidated on update/delete.
 *
 * @module modules/organization/organization.service
 * @requires {@link module:config/db} - Prisma client for Organization model
 */
import { prisma } from '../../config/db.js';

/**
 * Slugs reserved for static file paths and internal routes.
 *
 * These cannot be used as organization slugs because they would conflict
 * with Express static file routes or global route prefixes. Validated
 * on organization creation.
 */
export const RESERVED_SLUGS = new Set([
  'css', 'js', 'frontend', 'images', 'favicon.ico',
  'api', 'auth', 'shared', 'maps', 'health', 'org-assets', 'admin',
]);

/**
 * In-memory cache entry for an organization lookup.
 * @property org - The cached organization data
 * @property expiresAt - Timestamp (ms) when this cache entry expires
 */
interface CachedOrg {
  org: {
    id: string;
    slug: string;
    name: string;
    isDefault: boolean;
    config: string;
  };
  expiresAt: number;
}

/** In-memory org cache keyed by slug. TTL: 5 minutes. Invalidated on update/delete. */
const orgCache = new Map<string, CachedOrg>();
/** Cache entry time-to-live in milliseconds. */
const CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * Invalidate the cache entry for a given slug.
 * @param slug - Organization slug to invalidate
 */
function invalidateOrgCache(slug: string): void {
  orgCache.delete(slug);
}

/**
 * Get an organization by slug, with in-memory caching.
 *
 * Returns a cached result if the entry exists and hasn't expired (5 min TTL).
 * On cache miss, queries the database and caches the result. A `null` result
 * (unknown slug) is NOT cached — repeated lookups for invalid slugs will hit the DB.
 *
 * @param slug - URL-safe organization slug (e.g. `"public"`, `"my-school"`)
 * @returns The organization `{ id, slug, name, isDefault, config }`, or `null`
 */
export async function getOrganizationBySlug(slug: string) {
  const cached = orgCache.get(slug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.org;
  }

  const org = await prisma.organization.findUnique({
    where: { slug },
    select: { id: true, slug: true, name: true, isDefault: true, config: true },
  });

  if (org) {
    orgCache.set(slug, { org, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  return org;
}

/**
 * Slug of the default organization, resolved once per process.
 * Neither the slug nor the `isDefault` flag can be changed through the app,
 * so this never goes stale; the org record itself still comes from the
 * regular (invalidated) slug cache.
 */
let defaultOrgSlug: string | null = null;

/**
 * Get the default organization (the one with `isDefault: true`).
 *
 * Used for settings that are global to the installation but stored in an
 * organization's config — the feedback email address, for example.
 *
 * @returns The default organization, or `null` if no organization is marked default
 */
export async function getDefaultOrganization() {
  if (!defaultOrgSlug) {
    const org = await prisma.organization.findFirst({
      where: { isDefault: true },
      select: { slug: true },
    });
    if (!org) return null;
    defaultOrgSlug = org.slug;
  }
  return getOrganizationBySlug(defaultOrgSlug);
}

/**
 * Parse the JSON config string from an organization record.
 * Returns an empty object on parse failure (malformed JSON in DB).
 *
 * @param configJson - Raw JSON string from `Organization.config`
 * @returns Parsed config overrides as a plain object
 */
export function parseOrgConfig(configJson: string | undefined | null): Record<string, unknown> {
  try {
    return JSON.parse(configJson || '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Org config key holding the optional list of email domains allowed to log in. */
export const ALLOWED_EMAIL_DOMAINS_KEY = 'allowedEmailDomains';

/** A bare domain name: labels of letters/digits/hyphens, at least one dot. */
export const EMAIL_DOMAIN_PATTERN = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Read the allowed email domains from a parsed org config.
 *
 * Organizations are open by default: a missing or empty list means anyone may
 * log in. Accepts an array or a comma-separated string (hand-written config),
 * normalizes to lowercase without a leading `@`, and drops anything that is
 * not a domain name.
 *
 * @param config - Parsed org config (see {@link parseOrgConfig})
 * @returns Normalized domain list; empty = no restriction
 */
export function getAllowedEmailDomains(config: Record<string, unknown> | undefined): string[] {
  const raw = config?.[ALLOWED_EMAIL_DOMAINS_KEY];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return list
    .filter((d): d is string => typeof d === 'string')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter((d) => EMAIL_DOMAIN_PATTERN.test(d));
}

/**
 * Whether an email address belongs to one of the given domains.
 * Subdomains count: `school.example` also admits `student.school.example`.
 *
 * @param email - Normalized (lowercase) email address
 * @param domains - Output of {@link getAllowedEmailDomains}
 * @returns `true` if the address's domain is, or is under, a listed domain
 */
export function emailMatchesDomains(email: string, domains: string[]): boolean {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/**
 * List all organizations.
 * @returns Array of organizations (without config for list view)
 */
export async function listOrganizations() {
  return prisma.organization.findMany({
    select: { id: true, slug: true, name: true, isDefault: true, createdAt: true },
    orderBy: { name: 'asc' },
  });
}

/**
 * Create a new organization.
 *
 * Validates that the slug is not in the reserved set before creating.
 * The config defaults to `"{}"` if not provided.
 *
 * @param data - Organization creation data
 * @param data.slug - URL-safe slug (lowercase alphanumeric + hyphens)
 * @param data.name - Human-readable display name
 * @param data.config - Optional JSON string of frontend config overrides
 * @param data.defaultCanvasSvg - Optional SVG content for org-specific default canvas
 * @returns The created organization record
 * @throws {Error} If the slug is in the RESERVED_SLUGS set
 * @throws {PrismaClientKnownRequestError} If the slug already exists (unique constraint)
 */
export async function createOrganization(data: {
  slug: string;
  name: string;
  config?: string;
  defaultCanvasSvg?: string;
}) {
  if (RESERVED_SLUGS.has(data.slug)) {
    throw new Error(`Slug "${data.slug}" is reserved`);
  }

  return prisma.organization.create({
    data: {
      slug: data.slug,
      name: data.name,
      config: data.config ?? '{}',
      defaultCanvasSvg: data.defaultCanvasSvg,
    },
  });
}

/**
 * Update an existing organization.
 *
 * After updating, invalidates the org cache entry so the next request
 * picks up the new values.
 *
 * @param id - Organization UUID
 * @param data - Fields to update (all optional)
 * @param data.name - New display name
 * @param data.config - New JSON config string
 * @param data.defaultCanvasSvg - New SVG content, or `null` to remove
 * @returns The updated organization record
 * @throws {PrismaClientKnownRequestError} If the organization does not exist
 */
export async function updateOrganization(id: string, data: {
  name?: string;
  config?: string;
  defaultCanvasSvg?: string | null;
}) {
  const updated = await prisma.organization.update({
    where: { id },
    data,
  });
  invalidateOrgCache(updated.slug);
  return updated;
}

/**
 * Get the default canvas SVG content for an organization.
 * Lightweight query — only loads the SVG field when explicitly requested.
 * @param slug - Organization slug
 * @returns The SVG content string, or null if org not found or no custom canvas
 */
export async function getOrganizationCanvasBySlug(slug: string): Promise<string | null> {
  const org = await prisma.organization.findUnique({
    where: { slug },
    select: { defaultCanvasSvg: true },
  });
  return org?.defaultCanvasSvg ?? null;
}

/**
 * Delete an organization by ID.
 *
 * Prevents deletion of the default organization (the one with `isDefault: true`).
 * Invalidates the cache entry before deletion. Cascade deletes all related
 * members and maps (configured in the Prisma schema).
 *
 * @param id - Organization UUID
 * @throws {Error} If the organization has `isDefault: true`
 * @throws {PrismaClientKnownRequestError} If the organization does not exist
 */
export async function deleteOrganization(id: string) {
  const org = await prisma.organization.findUnique({ where: { id } });
  if (org?.isDefault) {
    throw new Error('Cannot delete the default organization');
  }
  if (org) {
    invalidateOrgCache(org.slug);
  }
  return prisma.organization.delete({ where: { id } });
}
