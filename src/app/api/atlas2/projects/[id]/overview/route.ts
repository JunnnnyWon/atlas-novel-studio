import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { toProjectMetadata } from "@/lib/atlas2/project-view";
import type { CharacterSeed, EpisodeSeed } from "@/lib/atlas2/types";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function strings(value: unknown, limit: number) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()).slice(0, limit)
    : [];
}

function characters(value: unknown): CharacterSeed[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({
      name: typeof item.name === "string" ? item.name.trim().slice(0, 40) : "",
      role: typeof item.role === "string" ? item.role.trim().slice(0, 60) : "",
      note: typeof item.note === "string" ? item.note.trim().slice(0, 180) : "",
      voiceSamples: Array.isArray(item.voiceSamples)
        ? item.voiceSamples.filter((sample): sample is string => typeof sample === "string" && sample.trim().length > 0).map((sample) => sample.trim().slice(0, 160)).slice(0, 6)
        : undefined,
    }))
    .filter((item) => item.name.length > 0)
    .slice(0, 12);
}

function episodes(value: unknown): EpisodeSeed[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item, index) => ({
      no: typeof item.no === "number" && Number.isFinite(item.no) ? Math.max(1, Math.floor(item.no)) : index + 1,
      title: typeof item.title === "string" ? item.title.trim().slice(0, 80) : "",
      beat: typeof item.beat === "string" ? item.beat.trim().slice(0, 260) : "",
    }))
    .filter((item) => item.title.length > 0 || item.beat.length > 0)
    .slice(0, 30);
}

async function handlePATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
  const logline = typeof body.logline === "string" ? body.logline.trim().slice(0, 300) : "";
  const premise = typeof body.premise === "string" ? body.premise.trim().slice(0, 800) : "";
  if (!title || !logline || !premise) {
    return NextResponse.json({ error: "작품 제목, 한 줄 소개, 작품 전제를 입력하세요." }, { status: 400 });
  }
  project.title = title;
  project.topic = title;
  project.genre = typeof body.genre === "string" && body.genre.trim() ? body.genre.trim().slice(0, 80) : "장르 미분류";
  project.logline = logline;
  project.premise = premise;
  project.toneTags = strings(body.toneTags, 6);
  project.characters = characters(body.characters);
  project.episodeSeeds = episodes(body.episodeSeeds);
  project.styleGuide = strings(body.styleGuide, 12);
  project.overviewStatus = "ready";
  const saved = await saveProject(project, auth.actor.userId);
  return NextResponse.json({ project: toProjectMetadata(saved) });
}

export const PATCH = trackRoute("overview.edited", handlePATCH);
