export type LoadResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export async function loadJson<T>(path: string): Promise<LoadResult<T>> {
  try {
    const response = await fetch(path, { credentials: "include", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const body = data as { reason?: string; error?: string };
      return { ok: false, status: response.status, error: String(body.reason || body.error || "요청 실패") };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, status: 0, error: "네트워크 오류" };
  }
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ko-KR", { year: "2-digit", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

export function formatClock(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(date);
}

export function formatDay(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" }).format(date);
}

export function relativeTime(value: string | null | undefined) {
  if (!value) return "기록 없음";
  const ms = Date.now() - new Date(value).getTime();
  if (Number.isNaN(ms)) return "—";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}일 전`;
  const months = Math.round(days / 30);
  return months < 12 ? `${months}개월 전` : `${Math.round(months / 12)}년 전`;
}

export function money(value: number) {
  if (!value || value <= 0) return "$0";
  if (value >= 1) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(4)}`;
}

export function count(value: number) {
  return (value ?? 0).toLocaleString("ko-KR");
}

export function initial(name: string | null | undefined, email: string | null | undefined) {
  const source = (name || email || "?").trim();
  return source.slice(0, 1).toUpperCase();
}
