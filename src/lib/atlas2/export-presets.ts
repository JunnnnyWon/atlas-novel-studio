export type ExportPreset = "contest" | "cp-review" | "serial-proposal" | "backup";

export type ExportInclude = {
  overview: boolean;
  characters: boolean;
  canon: boolean;
  foreshadowing: boolean;
  chapterSummaries: boolean;
  manuscripts: boolean;
};

export const EXPORT_PRESETS: ExportPreset[] = ["contest", "cp-review", "serial-proposal", "backup"];

export const PRESET_LABEL: Record<ExportPreset, string> = {
  contest: "공모전",
  "cp-review": "CP 검토",
  "serial-proposal": "연재 제안",
  backup: "전체 백업",
};

export const PRESET_SUBTITLE: Record<ExportPreset, string> = {
  contest: "공모전 자료",
  "cp-review": "CP 검토 자료",
  "serial-proposal": "연재 제안 자료",
  backup: "JSON 백업",
};

export const PRESET_INCLUDE: Record<ExportPreset, ExportInclude> = {
  contest: {
    overview: true,
    characters: true,
    canon: false,
    foreshadowing: false,
    chapterSummaries: true,
    manuscripts: true,
  },
  "cp-review": {
    overview: true,
    characters: true,
    canon: true,
    foreshadowing: true,
    chapterSummaries: true,
    manuscripts: true,
  },
  "serial-proposal": {
    overview: true,
    characters: true,
    canon: true,
    foreshadowing: false,
    chapterSummaries: true,
    manuscripts: false,
  },
  backup: {
    overview: true,
    characters: true,
    canon: true,
    foreshadowing: true,
    chapterSummaries: true,
    manuscripts: true,
  },
};

export const INCLUDE_LABEL: Record<keyof ExportInclude, string> = {
  overview: "작품 개요",
  characters: "등장인물",
  canon: "설정집",
  foreshadowing: "복선",
  chapterSummaries: "회차 요약",
  manuscripts: "원고",
};

export function isExportPreset(value: unknown): value is ExportPreset {
  return typeof value === "string" && (EXPORT_PRESETS as string[]).includes(value);
}

export function resolveExportInclude(preset?: ExportPreset, include?: Partial<ExportInclude>, manuscripts?: boolean): ExportInclude {
  const base = preset ? { ...PRESET_INCLUDE[preset] } : {
    overview: true,
    characters: true,
    canon: true,
    foreshadowing: true,
    chapterSummaries: true,
    manuscripts: manuscripts === true,
  };
  if (include) {
    for (const key of Object.keys(base) as (keyof ExportInclude)[]) {
      if (typeof include[key] === "boolean") base[key] = include[key]!;
    }
  } else if (typeof manuscripts === "boolean") {
    base.manuscripts = manuscripts;
  }
  return base;
}
