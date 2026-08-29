const DB_NAME = "atlas2-manuscript-recovery";
const STORE = "drafts";

export type LocalChapterSnapshot = {
  projectId: string;
  chapterId: string;
  baseVersion: number;
  title: string;
  content: string;
  contentRich: Record<string, unknown> | null;
  updatedAt: number;
};

function keyOf(projectId: string, chapterId: string) {
  return `${projectId}:${chapterId}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function putLocalChapterSnapshot(snapshot: LocalChapterSnapshot): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(snapshot, keyOf(snapshot.projectId, snapshot.chapterId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getLocalChapterSnapshot(projectId: string, chapterId: string): Promise<LocalChapterSnapshot | null> {
  if (typeof indexedDB === "undefined") return null;
  const db = await openDb();
  const snapshot = await new Promise<LocalChapterSnapshot | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(keyOf(projectId, chapterId));
    request.onsuccess = () => resolve((request.result as LocalChapterSnapshot | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return snapshot;
}

export async function deleteLocalChapterSnapshot(projectId: string, chapterId: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(keyOf(projectId, chapterId));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export function atlasDeviceId(): string {
  if (typeof window === "undefined") return "";
  const key = "atlas-device-id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = window.crypto?.randomUUID?.() || `dev_${Date.now().toString(36)}`;
    window.localStorage.setItem(key, id);
  }
  return id;
}
