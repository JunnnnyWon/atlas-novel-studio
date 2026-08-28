export const DOCK_PANELS = ["canon", "ask", "review", "overview"] as const;
export type DockPanel = (typeof DOCK_PANELS)[number];

export type StudioSearch = {
  panel: DockPanel | null;
  inbox: boolean;
  focus: boolean;
};

export function parseDockPanel(value: string | null | undefined): DockPanel | null {
  if (value === "canon" || value === "ask" || value === "review" || value === "overview") return value;
  return null;
}

export function parseStudioSearch(input: { get: (key: string) => string | null }): StudioSearch {
  return {
    panel: parseDockPanel(input.get("panel")),
    inbox: input.get("inbox") === "1",
    focus: input.get("focus") === "1",
  };
}

export function studioSearchString(search: StudioSearch): string {
  const params = new URLSearchParams();
  if (search.panel) params.set("panel", search.panel);
  if (search.inbox) params.set("inbox", "1");
  if (search.focus) params.set("focus", "1");
  return params.toString();
}

export function studioPath(projectId: string, chapterId?: string | null): string {
  return chapterId ? `/w/${projectId}/${chapterId}` : `/w/${projectId}`;
}

export function studioHref(
  projectId: string,
  chapterId: string | null | undefined,
  search: Partial<StudioSearch> = {}
): string {
  const full: StudioSearch = {
    panel: search.panel === undefined ? null : search.panel,
    inbox: Boolean(search.inbox),
    focus: Boolean(search.focus),
  };
  const path = studioPath(projectId, chapterId);
  const qs = studioSearchString(full);
  return qs ? `${path}?${qs}` : path;
}

export function mergeStudioSearch(current: StudioSearch, patch: Partial<StudioSearch>): StudioSearch {
  return {
    panel: patch.panel === undefined ? current.panel : patch.panel,
    inbox: patch.inbox === undefined ? current.inbox : patch.inbox,
    focus: patch.focus === undefined ? current.focus : patch.focus,
  };
}

export function resolveStudioChapterId(
  manuscripts: Array<{ id: string; deletedAt?: number }>,
  requestedId?: string | null
): string | null {
  const live = manuscripts.filter((chapter) => !chapter.deletedAt);
  if (requestedId && live.some((chapter) => chapter.id === requestedId)) return requestedId;
  return live[0]?.id ?? null;
}
