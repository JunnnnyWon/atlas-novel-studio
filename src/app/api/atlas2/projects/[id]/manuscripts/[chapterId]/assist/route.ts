import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { runManuscriptAssist } from "@/lib/atlas2/ai";
import { filterPreservedAlternatives, filterVoicePreservedAlternatives } from "@/lib/atlas2/assist-apply";
import { createAssistSnapshot, publicAssistSnapshot } from "@/lib/atlas2/assist-store";
import { findChapter } from "@/lib/atlas2/manuscript";
import { getProject } from "@/lib/atlas2/store";
import type { ManuscriptAssistAction, ManuscriptAssistResult } from "@/lib/atlas2/types";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS: ManuscriptAssistAction[] = [
  "polish",
  "polish-sentence",
  "polish-dialogue",
  "dialogue",
  "raise-immersion",
  "immersion",
  "mobile-breath",
  "webnovel-flow",
  "clarify",
  "preserve-tone",
  "diagnose",
  "canon-check",
  "canon-conflict",
  "pov-diagnose",
  "redundancy-diagnose",
];

async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ id: string; chapterId: string }> }
) {
  const { id, chapterId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const chapter = findChapter(project, chapterId);
  if (!chapter) return NextResponse.json({ error: "회차를 찾을 수 없습니다." }, { status: 404 });
  let body: { action?: ManuscriptAssistAction; start?: number; end?: number; version?: number };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (body.version !== chapter.version) {
    return NextResponse.json({ error: "저장된 원고 버전이 달라졌습니다. 저장 후 다시 요청하세요." }, { status: 409 });
  }
  if (!body.action || !ACTIONS.includes(body.action)) return NextResponse.json({ error: "지원하지 않는 편집 명령입니다." }, { status: 400 });
  const bodyText = chapter.content || "";
  const start = Number(body.start);
  const end = Number(body.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > bodyText.length) {
    return NextResponse.json({ error: "도움을 받을 문장을 선택하세요." }, { status: 400 });
  }
  if (end - start > 4_000) return NextResponse.json({ error: "선택 영역은 4,000자까지 요청할 수 있습니다." }, { status: 413 });
  const selectedText = bodyText.slice(start, end);
  let result: ManuscriptAssistResult;
  if (process.env.ATLAS2_E2E_STUB === "1") {
    result = {
      action: body.action,
      diagnosis: "테스트용 편집 의견입니다.",
      alternatives: [`${selectedText} (다듬음)`],
      canonEvidence: [],
      provider: "local",
      available: true,
    };
  } else {
    result = await runManuscriptAssist({
      project,
      action: body.action,
      selectedText,
      before: bodyText.slice(Math.max(0, start - 2_000), start),
      after: bodyText.slice(end, end + 2_000),
    });
  }
  const voices = project.characters.flatMap((character) => character.voiceSamples || []);
  result.alternatives = body.action === "polish-dialogue" || body.action === "dialogue"
    ? filterVoicePreservedAlternatives(selectedText, result.alternatives, voices)
    : filterPreservedAlternatives(selectedText, result.alternatives);
  const stored = await createAssistSnapshot({
    projectId: id,
    chapterId,
    chapterVersion: chapter.version,
    selectionStart: start,
    selectionEnd: end,
    selectedText,
    action: body.action,
    alternatives: result.alternatives,
  });
  result.snapshot = publicAssistSnapshot(stored);
  return NextResponse.json({ result });
}

export const POST = trackRoute("assist.requested", handlePOST, {
  requestJson: true,
  responseJson: true,
  props: ({ requestBody, responseBody }) => {
    const start = Number(field(requestBody, "start") ?? 0);
    const end = Number(field(requestBody, "end") ?? 0);
    return {
      action: field(requestBody, "action"),
      selectionChars: Number.isFinite(end - start) ? Math.max(0, end - start) : undefined,
      provider: field(responseBody, "result", "provider"),
      fallback: field(responseBody, "result", "fallback"),
      alternatives: lengthOf(field(responseBody, "result", "alternatives")),
    };
  },
});
