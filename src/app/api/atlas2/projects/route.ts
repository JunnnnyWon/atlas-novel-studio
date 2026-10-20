import { NextResponse } from "next/server";
import { listArchivedProjects, listProjects, newId, saveProject } from "@/lib/atlas2/store";
import { runGenesis } from "@/lib/atlas2/ai";
import type { Project } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  const archived = new URL(request.url).searchParams.get("archived") === "1";
  const projects = archived
    ? await listArchivedProjects(auth.actor.userId)
    : await listProjects(auth.actor.userId);
  return NextResponse.json({ projects });
}

async function handlePOST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  let body: { topic?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const topic = (body.topic || "").trim();
  if (topic.length < 2) {
    return NextResponse.json({ error: "작품 주제를 한 줄 이상 입력하세요." }, { status: 400 });
  }

  const run = await runGenesis(topic);
  const now = Date.now();
  const project: Project = {
    id: newId("proj"),
    title: run.result.title,
    topic,
    genre: run.result.genre,
    logline: run.result.logline,
    premise: run.result.premise,
    toneTags: run.result.toneTags,
    characters: run.result.characters,
    episodeSeeds: run.result.episodeSeeds,
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "idea",
    manuscripts: [],
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: run.provider,
    genesisFallback: run.fallback,
  };
  const saved = await saveProject(project, auth.actor.userId);
  return NextResponse.json({ project: saved, provider: run.provider, fallback: run.fallback });
}

export const POST = trackRoute("project.created", handlePOST, {
  responseJson: true,
  ids: ({ responseBody }) => ({ projectId: field(responseBody, "project", "id") }),
  props: ({ responseBody }) => ({
    mode: "idea",
    provider: field(responseBody, "provider"),
    fallback: field(responseBody, "fallback"),
    genre: field(responseBody, "project", "genre"),
    characters: lengthOf(field(responseBody, "project", "characters")),
    episodeSeeds: lengthOf(field(responseBody, "project", "episodeSeeds")),
  }),
});
