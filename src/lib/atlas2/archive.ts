export const ARCHIVE_RESTORE_MS = 30 * 24 * 60 * 60 * 1000;

export function isArchiveRestorable(archivedAt: number | undefined, now = Date.now()) {
  if (!archivedAt) return false;
  return now - archivedAt < ARCHIVE_RESTORE_MS;
}
