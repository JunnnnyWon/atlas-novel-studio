import { NextResponse } from "next/server";
import { getProject, newId, saveProject } from "@/lib/atlas2/store";
import { runContext } from "@/lib/atlas2/ai";
import { answerSourceSnapshot, freshApprovedCanon } from "@/lib/atlas2/source-lifecycle";
import { defaultAskScope, scopedProjectForAsk } from "@/lib/atlas2/ask-scope";
import type { ContextAnswer } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }

  if (body.pinAnswerId) {
    const answer = project.answers.find((item) => item.id === body.pinAnswerId);
    if (!answer) return NextResponse.json({ error: "답을 찾을 수 없습니다." }, { status: 404 });
    answer.pinned = body.pinned !== false;
    await saveProject(project, auth.actor.userId);
    return NextResponse.json({ answer });
  }

  const question = (body.question || "").trim();
  if (question.length < 2) return NextResponse.json({ error: "질문을 입력하세요." }, { status: 400 });

  const current = visibleChapters(project).find((chapter) => chapter.id === body.currentChapterId);
  const scope = body.scope || defaultAskScope(current?.order);
  const parent = body.parentAnswerId ? project.answers.find((item) => item.id === body.parentAnswerId) : undefined;
  const threadId = body.threadId || parent?.threadId || newId("thread");
  const scoped = scopedProjectForAsk(project, scope, question);
  const run = await runContext(scoped, question);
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
        chapterId: source?.manuscriptChapterId,
        start: span?.start,
        end: span?.end,
      };
    }),
    uncertainty: run.uncertainty,
    scope,
    sourceSnapshot: answerSourceSnapshot(scoped),
    canonSnapshotIds: freshApprovedCanon(scoped, scope.throughChapterOrder).map((candidate) => candidate.id),
    stale: false,
    provider: run.provider,
    fallback: run.fallback,
    retrievalMode: run.retrievalMode,
  };
  project.answers.unshift(answer);
  project.answers = project.answers.slice(0, 30);
  await saveProject(project, auth.actor.userId);
  return NextResponse.json({ answer });
}

export const POST = trackRoute("ask.asked", handlePOST, {
  requestJson: true,
  responseJson: true,
  name: ({ requestBody }) => (field(requestBody, "pinAnswerId") ? "ask.pinned" : "ask.asked"),
  props: ({ requestBody, responseBody }) => ({
    scope: typeof field(requestBody, "scope") === "string" ? field(requestBody, "scope") : field(requestBody, "scope", "kind"),
    followUp: Boolean(field(requestBody, "parentAnswerId")),
    questionChars: lengthOf(field(requestBody, "question")),
    provider: field(responseBody, "answer", "provider"),
    fallback: field(responseBody, "answer", "fallback"),
    citations: lengthOf(field(responseBody, "answer", "citations")),
    pinned: field(requestBody, "pinned"),
  }),
});
