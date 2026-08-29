export const LAST_STUDIO_KEY = "atlas-last-studio-v1";

export type LastStudio = {
  projectId: string;
  chapterId: string | null;
};

export function parseLastStudio(raw: string | null | undefined): LastStudio | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LastStudio>;
    if (typeof parsed.projectId !== "string" || !parsed.projectId.trim()) return null;
    return {
      projectId: parsed.projectId,
      chapterId: typeof parsed.chapterId === "string" && parsed.chapterId ? parsed.chapterId : null,
    };
  } catch {
    return null;
  }
}

export function readLastStudio(): LastStudio | null {
  if (typeof window === "undefined") return null;
  return parseLastStudio(window.localStorage.getItem(LAST_STUDIO_KEY));
}

export function writeLastStudio(entry: LastStudio) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LAST_STUDIO_KEY, JSON.stringify(entry));
}

export function continueHref(entry: LastStudio | null, fallbackProjectId?: string, fallbackChapterId?: string | null) {
  const projectId = entry?.projectId || fallbackProjectId;
  if (!projectId) return "/projects";
  const chapterId = entry?.chapterId || fallbackChapterId;
  return chapterId ? `/w/${projectId}/${chapterId}` : `/w/${projectId}`;
}
