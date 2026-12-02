import { db, initDB } from "@/services/database";
import { type FolderItem, type VideoItem } from "@/types/player";
import { log } from "@/utils/logger";

const L = log('FolderService');

export type FolderVideoSortField = "dateAdded" | "title" | "size";
export type FolderVideoSortDirection = "asc" | "desc";

type FolderRow = {
  id: string;
  name: string;
  coverUri: string | null;
  coverHash: string | null;
  videoCount: number;
  unwatchedCount: number;
  updatedAt: number;
  isPrivate: number;
};

type FolderVideoRow = {
  id: string;
  title: string;
  path: string;
  duration: number;
  thumbnail: string | null;
  thumbnailHash: string | null;
  folder: string | null;
  lastPlayed: number | null;
  lastPosition: number | null;
  playCount: number;
  isFavorite: number;
  size: number;
  dateAdded: number;
  mimeType: string | null;
  watchedAt: number | null;
  mediaType: string | null;
};

function mapFolderRow(row: FolderRow): FolderItem {
  return {
    id: row.id,
    name: row.name,
    coverUri: row.coverUri ?? undefined,
    coverHash: row.coverHash ?? undefined,
    videoCount: Number(row.videoCount ?? 0),
    unwatchedCount: Number(row.unwatchedCount ?? 0),
    updatedAt: Number(row.updatedAt ?? 0),
    isPrivate: Boolean(row.isPrivate),
  };
}

function mapFolderVideoRow(row: FolderVideoRow): VideoItem {
  return {
    id: row.id,
    title: row.title,
    uri: row.path,
    duration: Number(row.duration ?? 0),
    thumbnail: row.thumbnail ?? undefined,
    thumbnailHash: row.thumbnailHash ?? undefined,
    folder: row.folder ?? undefined,
    lastPosition: row.lastPosition ?? undefined,
    playCount: Number(row.playCount ?? 0),
    isFavorite: Boolean(row.isFavorite),
    size: Number(row.size ?? 0),
    dateAdded: Number(row.dateAdded ?? 0),
    mimeType: row.mimeType ?? undefined,
    watchedAt: row.watchedAt ?? row.lastPlayed ?? undefined,
    mediaType: row.mediaType === "audio" ? "audio" : "video",
  };
}

let syncPending = false;

export async function syncFoldersFromVideos() {
  await initDB();

  if (syncPending) { L.sync('syncFoldersFromVideos skipped (pending)'); return; }
  syncPending = true;
  L.sync('syncFoldersFromVideos start');

  try {
    await db.withTransactionAsync(async () => {
      // Remove folders that no longer have any active videos
      await db.runAsync(
        `DELETE FROM Folders
         WHERE id NOT IN (
           SELECT DISTINCT folder FROM Videos
           WHERE folder IS NOT NULL AND TRIM(folder) != ''
             AND mediaType = 'video' AND isDeleted = 0
         )`
      );

      // Upsert active folders — preserves isPrivate on conflict
      await db.runAsync(`
        INSERT INTO Folders (id, name, coverUri, coverHash, videoCount, unwatchedCount, updatedAt, isPrivate)
        SELECT
          v1.folder AS id,
          v1.folder AS name,
          (
            SELECT v2.thumbnail FROM Videos v2
            WHERE v2.folder = v1.folder AND v2.mediaType = 'video'
              AND v2.isDeleted = 0 AND v2.thumbnail IS NOT NULL AND TRIM(v2.thumbnail) != ''
            ORDER BY v2.dateAdded DESC, rowid DESC LIMIT 1
          ) AS coverUri,
          (
            SELECT v2.thumbnailHash FROM Videos v2
            WHERE v2.folder = v1.folder AND v2.mediaType = 'video'
              AND v2.isDeleted = 0 AND v2.thumbnailHash IS NOT NULL AND TRIM(v2.thumbnailHash) != ''
            ORDER BY v2.dateAdded DESC, rowid DESC LIMIT 1
          ) AS coverHash,
          COUNT(*) AS videoCount,
          SUM(CASE WHEN v1.playCount = 0 THEN 1 ELSE 0 END) AS unwatchedCount,
          MAX(v1.dateAdded) AS updatedAt,
          0 AS isPrivate
        FROM Videos v1
        WHERE v1.folder IS NOT NULL AND TRIM(v1.folder) != ''
          AND v1.mediaType = 'video' AND v1.isDeleted = 0
        GROUP BY v1.folder
        ON CONFLICT(id) DO UPDATE SET
          name         = excluded.name,
          coverUri     = excluded.coverUri,
          coverHash    = excluded.coverHash,
          videoCount   = excluded.videoCount,
          unwatchedCount = excluded.unwatchedCount,
          updatedAt    = excluded.updatedAt
      `);
    });
    L.sync('syncFoldersFromVideos done');
  } catch (err) {
    L.error('syncFoldersFromVideos failed', err);
    throw err;
  } finally {
    syncPending = false;
  }
}

export async function getFolders(limit = 50, offset = 0, query = "") {
  await initDB();
  const normalizedQuery = query.trim();
  const whereClause = normalizedQuery ? "WHERE name LIKE ?" : "";
  const params: unknown[] = normalizedQuery
    ? [`%${normalizedQuery}%`, limit, offset]
    : [limit, offset];
  const rows = await db.getAllAsync<FolderRow>(
    `SELECT id, name, coverUri, coverHash, videoCount, unwatchedCount, updatedAt, isPrivate
     FROM Folders
     ${whereClause}
     ORDER BY updatedAt DESC, name COLLATE NOCASE ASC
     LIMIT ? OFFSET ?`,
    params
  );
  return rows.map(mapFolderRow);
}

export async function getFolderCount(query = "") {
  await initDB();
  const normalizedQuery = query.trim();
  const result = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM Folders ${normalizedQuery ? "WHERE name LIKE ?" : ""}`,
    normalizedQuery ? [`%${normalizedQuery}%`] : []
  );
  return result?.count ?? 0;
}

export async function getPrivateFolderNames() {
  await initDB();
  const rows = await db.getAllAsync<{ name: string }>("SELECT name FROM Folders WHERE isPrivate = 1", []);
  return new Set(rows.map(row => row.name));
}

export async function getFolderById(id: string) {
  await initDB();
  const row = await db.getFirstAsync<FolderRow>(
    `SELECT id, name, coverUri, coverHash, videoCount, unwatchedCount, updatedAt, isPrivate
     FROM Folders
     WHERE id = ?`,
    [id]
  );
  return row ? mapFolderRow(row) : null;
}

function getFolderSortOrder(
  sortBy: FolderVideoSortField,
  direction: FolderVideoSortDirection
) {
  const dir = direction === "asc" ? "ASC" : "DESC";

  if (sortBy === "title") {
    return `title COLLATE NOCASE ${dir}, dateAdded DESC, rowid DESC`;
  }

  if (sortBy === "size") {
    return `size ${dir}, title COLLATE NOCASE ASC, rowid DESC`;
  }

  return `dateAdded ${dir}, rowid DESC`;
}

export async function getFolderVideos(
  folderId: string,
  limit = 20,
  offset = 0,
  sortBy: FolderVideoSortField = "dateAdded",
  direction: FolderVideoSortDirection = "desc"
) {
  await initDB();
  const orderBy = getFolderSortOrder(sortBy, direction);
  const rows = await db.getAllAsync<FolderVideoRow>(
    `SELECT *
     FROM Videos
     WHERE folder = ?
       AND mediaType = 'video'
       AND isDeleted = 0
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    [folderId, limit, offset]
  );

  return rows.map(mapFolderVideoRow);
}

export async function toggleFolderPrivacy(folderId: string) {
  await initDB();
  await db.runAsync(
    `UPDATE Folders
     SET isPrivate = CASE WHEN isPrivate = 1 THEN 0 ELSE 1 END
     WHERE id = ?`,
    [folderId]
  );
}
