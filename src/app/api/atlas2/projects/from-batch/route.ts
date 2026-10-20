import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { createImportBatch, validateImportItems, type ImportDestination, type ImportItemInput } from "@/lib/atlas2/imports";
import { inferGenre } from "@/lib/atlas2/engine";
import { archiveProject, newId, saveProject } from "@/lib/atlas2/store";
import type { Project } from "@/lib/atlas2/types";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  let body: { title?: string; destination?: ImportDestination; items?: ImportItemInput[] };
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "파일 목록을 읽지 못했습니다." }, { status: 400 }); }
  try { validateImportItems(body.items || []); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const now = Date.now();
  const firstName = body.items?.[0]?.filename.replace(/\.[^.]+$/, "") || "새 작품";
  const title = (body.title?.trim() || firstName).slice(0, 120);
  const project: Project = {
    id: newId("proj"), title, topic: title, genre: inferGenre(title),
    logline: "가져온 문서에서 시작한 작품입니다.",
    premise: "문서를 안전하게 저장한 뒤 필요한 시점에 전체 분석을 실행할 수 있습니다.",
    toneTags: [], characters: [], episodeSeeds: [], sources: [], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript", manuscripts: [], manuscriptRevisions: [], createdAt: now, updatedAt: now,
    genesisProvider: "local", genesisFallback: true, overviewStatus: "empty",
  };
  let savedProjectId = "";
  try {
    const saved = await saveProject(project, auth.actor.userId);
    savedProjectId = saved.id;
    const batch = await createImportBatch(saved.id, auth.actor.userId, body.destination || "manuscript", body.items || []);
    return NextResponse.json({ project: saved, batch }, { status: 201 });
  } catch (error) {
    if (savedProjectId) await archiveProject(savedProjectId).catch(() => false);
    return NextResponse.json({ error: (error as Error).message || "대량 가져오기를 시작하지 못했습니다." }, { status: 400 });
  }
}

export const POST = trackRoute("project.created", handlePOST, {
  responseJson: true,
  ids: ({ responseBody }) => ({ projectId: field(responseBody, "project", "id") }),
  props: ({ responseBody }) => ({
    mode: "batch",
    files: field(responseBody, "batch", "totalFiles"),
    bytes: field(responseBody, "batch", "totalBytes"),
    destination: field(responseBody, "batch", "destination"),
  }),
});
