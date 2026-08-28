import { NextResponse } from "next/server";
import { getProject, newId, saveProject } from "@/lib/atlas2/store";
import { runContext } from "@/lib/atlas2/ai";
import { answerSourceSnapshot, freshApprovedCanon } from "@/lib/atlas2/source-lifecycle";
import type { ContextAnswer } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  let body: { question?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const question = (body.question || "").trim();
  if (question.length < 2) return NextResponse.json({ error: "질문을 입력하세요." }, { status: 400 });

  const run = await runContext(project, question);
  const answer: ContextAnswer = {
    id: newId("ans"),
    createdAt: Date.now(),
    question,
    answer: run.answer,
    grounded: run.grounded,
    citations: run.citations,
    uncertainty: run.uncertainty,
    sourceSnapshot: answerSourceSnapshot(project),
    canonSnapshotIds: freshApprovedCanon(project).map((candidate) => candidate.id),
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
