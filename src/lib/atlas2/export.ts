// Submission-package export. Markdown + a valid DOCX that renders Korean.
// Deliberately no PDF: the previous build used a Helvetica base font that
// blanks all Hangul (audit finding B1). DOCX carries UTF-8 text and lets Word
// supply a CJK font; writers can print-to-PDF from there if they need a PDF.

import {
  PRESET_SUBTITLE,
  resolveExportInclude,
  type ExportInclude,
  type ExportPreset,
} from "./export-presets";
import { approvedCanon } from "./types";
import type { CanonKind, Project } from "./types";
import { visibleChapters } from "./source-lifecycle";

export type { ExportInclude, ExportPreset } from "./export-presets";
export { PRESET_INCLUDE, PRESET_LABEL, resolveExportInclude } from "./export-presets";

export type ExportSection = { heading: string; body: string };
export type ExportContract = { title: string; subtitle: string; sections: ExportSection[] };

function canonOf(project: Project, kind: CanonKind) {
  return approvedCanon(project).filter((c) => c.kind === kind);
}

function bullet(lines: string[]): string {
  return lines.length ? lines.map((l) => `- ${l}`).join("\n") : "_(등록된 항목 없음)_";
}

export type ExportOptions = {
  preset?: ExportPreset;
  include?: Partial<ExportInclude>;
  manuscripts?: boolean;
  chapterIds?: string[];
  firstN?: number;
  includeUnverifiedCanon?: boolean;
  jsonBackup?: boolean;
};

export function resolveExportChapterIds(project: Project, options: Pick<ExportOptions, "chapterIds" | "firstN"> = {}) {
  const live = visibleChapters(project);
  if (options.firstN && options.firstN > 0) return live.slice(0, options.firstN).map((chapter) => chapter.id);
  if (options.chapterIds?.length) return options.chapterIds;
  return live.map((chapter) => chapter.id);
}

export function chaptersForExport(project: Project, chapterIds?: string[]) {
  const live = visibleChapters(project);
  if (!chapterIds?.length) return live;
  const byId = new Map(live.map((chapter) => [chapter.id, chapter]));
  return chapterIds.map((id) => byId.get(id)).filter((chapter): chapter is NonNullable<typeof chapter> => Boolean(chapter));
}

export function unverifiedCanonCount(project: Project) {
  return project.candidates.filter((candidate) =>
    candidate.status === "needs_revalidation" || candidate.status === "pending"
  ).length;
}

export function buildContract(project: Project, selectedDraft?: string, options: ExportOptions = {}): ExportContract {
  const include = resolveExportInclude(options.preset, options.include, options.manuscripts);
  const chapterIds = resolveExportChapterIds(project, options);
  const characters = canonOf(project, "character");
  const settings = canonOf(project, "setting");
  const relationships = canonOf(project, "relationship");
  const foreshadow = canonOf(project, "foreshadowing");
  const events = canonOf(project, "event");
  const knowledge = canonOf(project, "knowledge");

  const characterLines = characters.length
    ? characters.map((c) => `**${c.title}** — ${c.statement}`)
    : project.characters.map((c) => `**${c.name}** (${c.role}) — ${c.note}`);

  const episodeLines = project.episodeSeeds.length
    ? project.episodeSeeds.map((e) => `${e.no}화 · ${e.title} — ${e.beat}`)
    : chaptersForExport(project, chapterIds)
      .map((chapter) => `${chapter.title} — ${(chapter.content || "").trim().length.toLocaleString("ko-KR")}자`);

  const sections: ExportSection[] = [];
  if (include.overview) {
    sections.push(
      { heading: "로그라인", body: project.logline || "_(미작성)_" },
      { heading: "전제", body: project.premise || "_(미작성)_" },
      { heading: "장르 · 톤", body: `${project.genre}${project.toneTags.length ? ` · ${project.toneTags.join(", ")}` : ""}` },
    );
  }
  if (include.characters) {
    sections.push({ heading: "등장인물", body: bullet(characterLines) });
  }
  if (include.canon) {
    sections.push(
      { heading: "핵심 설정", body: bullet(settings.map((c) => `${c.title} — ${c.statement}`)) },
      { heading: "주요 사건", body: bullet(events.map((c) => c.statement)) },
      { heading: "관계선", body: bullet(relationships.map((c) => c.statement)) },
    );
    if (knowledge.length) {
      sections.push({ heading: "지식 상태", body: bullet(knowledge.map((c) => `${c.title} — ${c.statement}`)) });
    }
  }
  if (include.foreshadowing) {
    sections.push({ heading: "복선 원장", body: bullet(foreshadow.map((c) => c.statement)) });
  }
  if (include.chapterSummaries) {
    sections.push({ heading: "회차 개요", body: bullet(episodeLines) });
  }
  if (selectedDraft && selectedDraft.trim()) {
    sections.push({ heading: "샘플 원고", body: selectedDraft.trim() });
  }
  if (include.manuscripts) {
    for (const chapter of chaptersForExport(project, chapterIds)) {
      sections.push({ heading: chapter.title, body: chapter.content || "_(빈 회차)_" });
    }
  }
  sections.push({
    heading: "근거 요약",
    body: `승인 canon ${approvedCanon(project).length}건 · 자료 ${project.sources.length}건 기준으로 조립됨. 승인되지 않은 후보는 제외되었습니다.`,
  });

  const pack = options.preset ? PRESET_SUBTITLE[options.preset] : "제출 패키지";
  return {
    title: project.title || "무제 작품",
    subtitle: `${pack} · ${project.genre}`,
    sections,
  };
}

export function renderMarkdown(contract: ExportContract): string {
  const parts = [`# ${contract.title}`, `> ${contract.subtitle}`, ""];
  for (const s of contract.sections) {
    parts.push(`## ${s.heading}`, "", s.body, "");
  }
  return parts.join("\n");
}

// --- DOCX (self-contained, UTF-8, Korean-safe) -------------------------------

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let c = index;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(entries: { name: string; body: string }[]): Buffer {
  const fileParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const time = 0;
  const day = (2026 - 1980) << 9 | (7 << 5) | 6;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const body = Buffer.from(entry.body, "utf8");
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    fileParts.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 38); // external attributes
    central.writeUInt32LE(offset, 42); // relative offset of local header
    centralParts.push(central, name);
    offset += local.length + name.length + body.length;
  }

  const centralStart = offset;
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(centralStart, 16);
  return Buffer.concat([...fileParts, centralDirectory, end]);
}

function paragraph(text: string, opts: { heading?: boolean } = {}): string {
  const runProps = opts.heading ? "<w:rPr><w:b/><w:sz w:val=\"30\"/></w:rPr>" : "";
  const spacing = opts.heading ? "<w:pPr><w:spacing w:before=\"240\" w:after=\"80\"/></w:pPr>" : "";
  return `<w:p>${spacing}<w:r>${runProps}<w:t xml:space="preserve">${xmlEscape(text || " ")}</w:t></w:r></w:p>`;
}

function documentXml(contract: ExportContract): string {
  const body: string[] = [];
  body.push(paragraph(contract.title, { heading: true }));
  body.push(paragraph(contract.subtitle));
  for (const s of contract.sections) {
    body.push(paragraph(s.heading, { heading: true }));
    for (const line of s.body.split("\n")) body.push(paragraph(line.replace(/^\*\*|\*\*/g, "").replace(/^- /, "· ")));
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${body.join("\n    ")}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
  </w:body>
</w:document>`;
}

export function renderDocx(contract: ExportContract): Buffer {
  return zipStore([
    {
      name: "[Content_Types].xml",
      body: `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
    },
    {
      name: "_rels/.rels",
      body: `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
    },
    { name: "word/document.xml", body: documentXml(contract) },
  ]);
}

export function buildJsonBackup(project: Project) {
  return {
    schema: "atlas2-backup-v1",
    title: project.title,
    genre: project.genre,
    logline: project.logline,
    premise: project.premise,
    toneTags: project.toneTags,
    characters: project.characters,
    episodeSeeds: project.episodeSeeds,
    styleGuide: project.styleGuide || [],
    manuscripts: visibleChapters(project).map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      order: chapter.order,
      content: chapter.content || "",
      contentRich: chapter.contentRich ?? null,
      version: chapter.version,
    })),
    revisions: project.manuscriptRevisions.map((revision) => ({
      id: revision.id,
      chapterId: revision.chapterId,
      title: revision.title,
      content: revision.content,
      contentRich: revision.contentRich ?? null,
      version: revision.version,
      reason: revision.reason,
      createdAt: revision.createdAt,
    })),
    settings: project.candidates.map((candidate) => ({
      id: candidate.id,
      kind: candidate.kind,
      title: candidate.title,
      statement: candidate.statement,
      status: candidate.status,
      evidenceSourceIds: candidate.evidenceSourceIds,
    })),
    sources: project.sources.map((source) => ({
      id: source.id,
      label: source.label,
      kind: source.kind,
      state: source.state,
      lineageKey: source.lineageKey,
      manuscriptChapterId: source.manuscriptChapterId,
      createdAt: source.createdAt,
    })),
  };
}

export const DOCX_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

