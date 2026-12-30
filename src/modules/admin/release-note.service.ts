/**
 * @fileoverview Release note service — CRUD operations for global release notes.
 *
 * Release notes are displayed on the welcome screen to inform users about
 * new features, fixes, and improvements. They are global (not org-scoped)
 * and managed by admins via the admin panel.
 *
 * @module modules/admin/release-note.service
 * @requires {@link module:config/db} - Prisma client
 */
import { prisma } from '../../config/db.js';

/**
 * List all release notes, newest first.
 * @returns Array of release notes with all fields.
 */
export async function listReleaseNotes() {
  return prisma.releaseNote.findMany({
    orderBy: { date: 'desc' },
  });
}

/**
 * Get a single release note by ID.
 * @param id - Release note UUID
 * @returns The release note, or null if not found.
 */
export async function getReleaseNoteById(id: string) {
  return prisma.releaseNote.findUnique({ where: { id } });
}

/**
 * Get the most recent release note (for the welcome screen).
 * @returns The latest release note by date, or null if none exist.
 */
export async function getLatestReleaseNote() {
  return prisma.releaseNote.findFirst({
    orderBy: { date: 'desc' },
  });
}

/**
 * Create a new release note.
 * @param data - Release note fields (version, date, items JSON string).
 * @returns The created release note.
 */
export async function createReleaseNote(data: {
  version: string;
  date: Date;
  items: string;
}) {
  return prisma.releaseNote.create({ data });
}

/**
 * Update an existing release note.
 * @param id - Release note UUID
 * @param data - Fields to update.
 * @returns The updated release note.
 */
export async function updateReleaseNote(id: string, data: {
  version?: string;
  date?: Date;
  items?: string;
}) {
  return prisma.releaseNote.update({ where: { id }, data });
}

/**
 * Delete a release note by ID.
 * @param id - Release note UUID
 */
export async function deleteReleaseNote(id: string) {
  return prisma.releaseNote.delete({ where: { id } });
}
