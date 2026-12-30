/**
 * @fileoverview Admin service — cross-organization query functions.
 *
 * Provides data access for the super admin panel (`/admin`). Unlike org-scoped
 * services, these functions query across ALL organizations — showing all users,
 * all maps, and all orgs with aggregated statistics.
 *
 * Access control is handled at the middleware level (`requireGlobalAdmin` / `requireGlobalAdminApi`),
 * not in this service layer.
 *
 * @module modules/admin/admin.service
 * @requires {@link module:config/db} - Prisma client
 */
import { prisma } from '../../config/db.js';

/**
 * List all users with their map count and membership count.
 *
 * Sorted by creation date (newest first) for the admin users table.
 * Uses Prisma `_count` for efficient aggregation.
 *
 * @returns Array of users with `{ id, email, role, lastLogin, createdAt, _count: { maps, memberships } }`
 */
export async function listUsers() {
  return prisma.user.findMany({
    select: {
      id: true,
      email: true,
      role: true,
      lastLogin: true,
      createdAt: true,
      _count: {
        select: {
          maps: true,
          memberships: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * List all maps across all organizations.
 *
 * Excludes the `content` and `thumbnail` blobs for performance — the admin
 * maps table only needs metadata. Includes related owner and organization info.
 *
 * @returns Array of maps with `{ id, title, createdAt, updatedAt, owner: { id, email }, organization: { id, name, slug } }`
 */
export async function listMaps() {
  return prisma.mapProject.findMany({
    select: {
      id: true,
      title: true,
      createdAt: true,
      updatedAt: true,
      owner: {
        select: { id: true, email: true },
      },
      organization: {
        select: { id: true, name: true, slug: true },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });
}

/**
 * List all organizations with member and map counts.
 *
 * Includes the `config` field so the admin can see the current overrides.
 * Uses Prisma `_count` for efficient aggregation of members and maps.
 *
 * @returns Array of orgs with `{ id, slug, name, isDefault, config, createdAt, _count: { members, maps } }`
 */
export async function listOrganizations() {
  return prisma.organization.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      isDefault: true,
      config: true,
      createdAt: true,
      _count: {
        select: {
          members: true,
          maps: true,
        },
      },
    },
    orderBy: { name: 'asc' },
  });
}

/**
 * Get a single organization by ID (for edit form).
 * @param id - Organization UUID
 * @returns The organization, or null
 */
export async function getOrganizationById(id: string) {
  return prisma.organization.findUnique({
    where: { id },
  });
}

/**
 * Delete a user by ID.
 *
 * Safety check: prevents the admin from deleting their own account.
 * Cascade deletes all related records (maps, OTP codes, memberships)
 * as configured in the Prisma schema.
 *
 * @param id - User UUID to delete
 * @param currentUserId - Currently authenticated admin's UUID (for self-delete prevention)
 * @throws {Error} If `id === currentUserId` (cannot delete own account)
 * @throws {PrismaClientKnownRequestError} If the user does not exist
 */
export async function deleteUser(id: string, currentUserId: string) {
  if (id === currentUserId) {
    throw new Error('Cannot delete your own account');
  }
  return prisma.user.delete({ where: { id } });
}

/**
 * Delete a map by ID.
 * @param id - Map UUID to delete
 */
export async function deleteMap(id: string) {
  return prisma.mapProject.delete({ where: { id } });
}

/**
 * Delete an organization by ID.
 *
 * Re-exported from {@link module:modules/organization/organization.service.deleteOrganization}
 * which prevents deletion of the default organization and invalidates the slug cache.
 * Cascade deletes all related OrganizationMember and MapProject records.
 */
export { deleteOrganization } from '../organization/organization.service.js';
