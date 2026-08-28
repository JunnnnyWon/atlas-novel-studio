export const PAGE_SIZE = 40;

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export function encodeCursor(sort: number, id: string): string {
  return Buffer.from(`${sort}:${id}`, "utf8").toString("base64url");
}

export function decodeCursor(raw: string | null | undefined): { sort: number; id: string } | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const split = decoded.indexOf(":");
    if (split <= 0) return null;
    const sort = Number(decoded.slice(0, split));
    const id = decoded.slice(split + 1);
    if (!Number.isFinite(sort) || !id) return null;
    return { sort, id };
  } catch {
    return null;
  }
}

export function paginateBy<T>(
  items: T[],
  cursor: string | null | undefined,
  key: (item: T) => { sort: number; id: string },
  limit = PAGE_SIZE,
): CursorPage<T> {
  const decoded = decodeCursor(cursor);
  const sorted = items.slice().sort((left, right) => {
    const a = key(left);
    const b = key(right);
    if (a.sort !== b.sort) return a.sort - b.sort;
    return a.id.localeCompare(b.id);
  });
  const start = decoded
    ? sorted.findIndex((item) => {
      const current = key(item);
      return current.sort > decoded.sort || (current.sort === decoded.sort && current.id > decoded.id);
    })
    : 0;
  const from = start < 0 ? sorted.length : start;
  const slice = sorted.slice(from, from + limit);
  const last = slice[slice.length - 1];
  const nextCursor = slice.length === limit && last ? encodeCursor(key(last).sort, key(last).id) : null;
  return { items: slice, nextCursor };
}
