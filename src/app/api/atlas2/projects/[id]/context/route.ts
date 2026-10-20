import { NextResponse } from "next/server";
import { getProject, newId } from "@/lib/atlas2/store";
import { updateProjectWithRetry } from "@/lib/atlas2/project-update";
import { runContext } from "@/lib/atlas2/ai";
import { answerSourceSnapshot, freshApprovedCanon } from "@/lib/atlas2/source-lifecycle";
import { defaultAskScope, scopedProjectForAsk } from "@/lib/atlas2/ask-scope";
import type { ContextAnswer, Project } from "@/lib/atlas2/types";
import { isAskKind } from "@/lib/atlas2/ask-kinds";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_SELECTION_CHARS = 2000;

function parseSelection(project: Project, raw: { chapterId?: unknown; start?: unknown; end?: unknown; text?: unknown } | undefined) {
  if (!raw || typeof raw.chapterId !== "string" || typeof raw.text !== "string") return null;
  const chapter = visibleChapters(project).find((item) => item.id === raw.chapterId);
  const text = raw.text.trim().slice(0, MAX_SELECTION_CHARS);
  if (!chapter || text.length < 2) return null;
  const start = typeof raw.start === "number" && Number.isFinite(raw.start) ? Math.max(0, Math.trunc(raw.start)) : 0;
  const end = typeof raw.end === "number" && Number.isFinite(raw.end) ? Math.max(start, Math.trunc(raw.end)) : start + text.length;
  return { chapterId: chapter.id, chapterTitle: chapter.title, start, end, text };
}

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  let body: {
    question?: string;
    threadId?: string;
    parentAnswerId?: string;
    pinAnswerId?: string;
    pinned?: boolean;
    scope?: ContextAnswer["scope"];
    currentChapterId?: string;
    kind?: unknown;
    selection?: { chapterId?: unknown; start?: unknown; end?: unknown; text?: unknown };
    feedbackAnswerId?: string;
    feedback?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }

  if (body.feedbackAnswerId) {
    let updated: ContextAnswer | undefined;
    await updateProjectWithRetry(id, auth.actor.userId, (latest) => {
      updated = latest.answers.find((item) => item.id === body.feedbackAnswerId);
      if (!updated) return false;
      if (body.feedback === "helpful" || body.feedback === "unhelpful") updated.feedback = body.feedback;
      else delete updated.feedback;
    });
    if (!updated) return NextResponse.json({ error: "답을 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ answer: updated });
  }

  if (body.pinAnswerId) {
    let updated: ContextAnswer | undefined;
    await updateProjectWithRetry(id, auth.actor.userId, (latest) => {
      updated = latest.answers.find((item) => item.id === body.pinAnswerId);
      if (!updated) return false;
      updated.pinned = body.pinned !== false;
    });
    if (!updated) return NextResponse.json({ error: "답을 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ answer: updated });
  }


  const question = (body.question || "").trim();
  if (question.length < 2) return NextResponse.json({ error: "질문을 입력하세요." }, { status: 400 });

  const current = visibleChapters(project).find((chapter) => chapter.id === body.currentChapterId);
  const scope = body.scope || defaultAskScope(current?.order);
  const parent = body.parentAnswerId ? project.answers.find((item) => item.id === body.parentAnswerId) : undefined;
  const threadId = body.threadId || parent?.threadId || newId("thread");
  // Last three turns of this thread, oldest first, as conversation context for follow-ups.
  const thread = parent
    ? project.answers
      .filter((item) => item.threadId === threadId && item.createdAt <= parent.createdAt)
      .sort((left, right) => left.createdAt - right.createdAt)
      .slice(-3)
      .map((item) => ({ question: item.question, conclusion: (item.conclusion || item.answer).replace(/\s+/g, " ").slice(0, 400) }))
    : undefined;
  const selection = parseSelection(project, body.selection);
  const kind = isAskKind(body.kind) ? body.kind : undefined;
  const scoped = scopedProjectForAsk(project, scope, question);
  const scopeChapter = typeof scope.throughChapterOrder === "number"
    ? visibleChapters(project).find((chapter) => chapter.order === scope.throughChapterOrder)
    : undefined;
  const run = await runContext(scoped, question, {
    kind,
    thread,
    selection: selection ? { chapterTitle: selection.chapterTitle, text: selection.text } : undefined,
    scopeLabel: scopeChapter ? `${scopeChapter.title}까지` : "전체 회차",
  });
  const answer: ContextAnswer = {
    id: newId("ans"),
    createdAt: Date.now(),
    threadId,
    parentAnswerId: parent?.id,
    question,
    answer: run.answer,
    grounded: run.grounded,
    citations: run.citations.map((citation) => {
      const source = scoped.sources.find((item) => item.id === citation.id || item.spans.some((span) => span.id === citation.id));
      const span = source?.spans.find((item) => item.id === citation.id);
      return {
        ...citation,
        chapterId: source?.manuscriptChapterId ?? citation.chapterId,
        start: span?.start ?? citation.start,
        end: span?.end ?? citation.end,
      };
    }),
    uncertainty: run.uncertainty,
    kind: run.kind,
    verdict: run.verdict,
    conclusion: run.conclusion,
    items: run.items,
    gaps: run.gaps,
    followUps: run.followUps,
    ...(selection ? { selection: { chapterId: selection.chapterId, start: selection.start, end: selection.end, text: selection.text } } : {}),
    scope,
    sourceSnapshot: answerSourceSnapshot(scoped),
    canonSnapshotIds: freshApprovedCanon(scoped, scope.throughChapterOrder).map((candidate) => candidate.id),
    stale: false,
    provider: run.provider,
    fallback: run.fallback,
    retrievalMode: run.retrievalMode,
  };
  // The model call takes seconds; save onto the latest project so an autosave
  // or chapter edit made meanwhile does not drop this answer.
  await updateProjectWithRetry(id, auth.actor.userId, (latest) => {
    latest.answers = [answer, ...latest.answers.filter((item) => item.id !== answer.id)].slice(0, 30);
  });
  return NextResponse.json({ answer });
}

export const POST = trackRoute("ask.asked", handlePOST, {
  requestJson: true,
  responseJson: true,
  name: ({ requestBody }) => (field(requestBody, "feedbackAnswerId")
    ? "ask.feedback"
    : field(requestBody, "pinAnswerId") ? "ask.pinned" : "ask.asked"),
  props: ({ requestBody, responseBody }) => ({
    scope: typeof field(requestBody, "scope") === "string" ? field(requestBody, "scope") : field(requestBody, "scope", "kind"),
    followUp: Boolean(field(requestBody, "parentAnswerId")),
    questionChars: lengthOf(field(requestBody, "question")),
    provider: field(responseBody, "answer", "provider"),
    fallback: field(responseBody, "answer", "fallback"),
    citations: lengthOf(field(responseBody, "answer", "citations")),
    pinned: field(requestBody, "pinned"),
    kind: field(responseBody, "answer", "kind"),
    requestedKind: field(requestBody, "kind"),
    verdict: field(responseBody, "answer", "verdict"),
    items: lengthOf(field(responseBody, "answer", "items")),
    gaps: lengthOf(field(responseBody, "answer", "gaps")),
    fromSelection: Boolean(field(requestBody, "selection")),
    feedback: field(requestBody, "feedback"),
  }),
});
