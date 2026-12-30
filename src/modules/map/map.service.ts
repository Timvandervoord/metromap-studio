/**
 * @fileoverview MapProject service — CRUD operations for metro map projects.
 *
 * All map operations are scoped to an organization. Maps belong to a user
 * (owner) within an organization. The `content` field stores the JSON blob
 * from the legacy rendering engine — treated as an opaque string by the backend.
 *
 * List operations (`getUserMaps`) exclude the `content` field to avoid
 * transferring large JSON blobs for the dashboard thumbnail grid.
 *
 * @module modules/map/map.service
 * @requires {@link module:config/db} - Prisma client for MapProject model
 */
import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';

/**
 * Get all maps for a specific user within an organization.
 *
 * Excludes the `content` field (potentially large JSON blob) for performance.
 * Results are sorted by most recently updated first — matching the dashboard display order.
 *
 * @param userId - Owner's UUID
 * @param organizationId - Organization UUID
 * @param limit - Optional maximum number of maps to return (default: all)
 * @returns Array of map projects (without `content`) sorted by `updatedAt` desc
 */
export async function getUserMaps(userId: string, organizationId: string, limit?: number) {
  return prisma.mapProject.findMany({
    where: { ownerId: userId, organizationId },
    take: limit,
    select: {
      id: true,
      title: true,
      description: true,
      isPublic: true,
      shareCode: true,
      thumbnail: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: 'desc' },
  });
}

/**
 * Count all maps for a specific user within an organization.
 *
 * Used to enforce per-user map limits (default 250, configurable per org).
 *
 * @param userId - Owner's UUID
 * @param organizationId - Organization UUID to scope the count to
 * @returns Number of maps owned by this user in the given organization
 */
export async function getUserMapCount(userId: string, organizationId: string) {
  return prisma.mapProject.count({ where: { ownerId: userId, organizationId } });
}

/**
 * Total stored size of a user's maps (content + thumbnail), across all organizations.
 *
 * Uses SQLite's `octet_length()`, which reads the stored length from the record
 * header instead of loading multi-MB content values — cheap enough to run on
 * every save. Bytes match `Buffer.byteLength(str, 'utf8')` (UTF-8 database).
 *
 * @param userId - Owner's UUID
 * @param excludeMapId - Map to leave out (the one being updated)
 * @returns Size in bytes
 */
export async function getUserStorageBytes(userId: string, excludeMapId?: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ bytes: bigint | number | null }[]>`
    SELECT SUM(octet_length(content) + COALESCE(octet_length(thumbnail), 0)) AS bytes
    FROM MapProject
    WHERE ownerId = ${userId} AND id <> ${excludeMapId ?? ''}`;
  return Number(rows[0]?.bytes ?? 0);
}

/**
 * Get a single map by ID.
 * @param id - Map UUID
 * @returns The full map project including content, or null
 */
export async function getMapById(id: string) {
  return prisma.mapProject.findUnique({ where: { id } });
}

/**
 * Get a map by its share code (for public access).
 * @param shareCode - The unique share code
 * @returns The map project if public, or null
 */
export async function getMapByShareCode(shareCode: string) {
  return prisma.mapProject.findUnique({
    where: { shareCode, isPublic: true },
  });
}

/**
 * Create a new map project within an organization.
 * @param ownerId - Owner's UUID
 * @param organizationId - Organization UUID
 * @param title - Map title
 * @param content - JSON content from the legacy engine
 * @param description - Optional map description
 * @param thumbnail - Optional base64 PNG thumbnail data URL
 * @returns The created map project
 */
export async function createMap(
  ownerId: string,
  organizationId: string,
  title: string,
  content: string,
  description?: string,
  thumbnail?: string,
) {
  return prisma.mapProject.create({
    data: { ownerId, organizationId, title, content, description, thumbnail },
  });
}

/**
 * Update an existing map project.
 * @param id - Map UUID
 * @param data - Fields to update
 * @returns The updated map project
 */
export async function updateMap(id: string, data: {
  title?: string;
  description?: string;
  content?: string;
  isPublic?: boolean;
  thumbnail?: string;
}) {
  // When making a map private, also clear the share code
  if (data.isPublic === false) {
    return prisma.mapProject.update({
      where: { id },
      data: { ...data, shareCode: null },
    });
  }
  return prisma.mapProject.update({ where: { id }, data });
}

/**
 * Delete a map project.
 * @param id - Map UUID
 */
export async function deleteMap(id: string) {
  return prisma.mapProject.delete({ where: { id } });
}

/**
 * Generate and assign a unique share code to a map.
 *
 * Creates a 128-bit (32 hex character) random code and marks the map as public.
 * The share link is global: `/shared/:code` (no org prefix needed).
 * If the map already has a share code, it will be replaced with a new one.
 *
 * @param id - Map UUID
 * @returns The updated map with the new share code and `isPublic: true`
 */
export async function generateShareCode(id: string) {
  const shareCode = crypto.randomBytes(16).toString('hex');
  return prisma.mapProject.update({
    where: { id },
    data: { shareCode, isPublic: true },
  });
}
