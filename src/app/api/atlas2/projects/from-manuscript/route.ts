import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { inferGenre } from "@/lib/atlas2/engine";
import { manuscriptFormatError } from "@/lib/atlas2/manuscript-formats";
import { extractFailureMessage } from "@/lib/atlas2/novel-import";
import { newId, saveProject } from "@/lib/atlas2/store";
import {
  extractFile,
  MANUSCRIPT_FILE_PATTERN,
  MAX_MANUSCRIPT_CHARS,
  suggestManuscriptTitles,
} from "@/lib/atlas2/text";
import type { ManuscriptChapter, Project } from "@/lib/atlas2/types";
import { findEpisodeHeadings } from "@/lib/atlas2/episode-headings";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  let title = "";
  let chapterTitle = "1화";
  let content = "";
  let sourceFilename = "원고.txt";
  let sourceKind: import("@/lib/atlas2/types").SourceKind = "txt";
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "가져올 원고 파일이 없습니다." }, { status: 400 });
    if (!MANUSCRIPT_FILE_PATTERN.test(file.name)) {
      return NextResponse.json({ error: manuscriptFormatError(file.name) }, { status: 400 });
    }
    const extracted = extractFile(file.name, Buffer.from(await file.arrayBuffer()));
    if (!extracted.ok) return NextResponse.json({ error: extractFailureMessage(extracted.reason) }, { status: 400 });
    content = extracted.text;
    sourceFilename = file.name;
    sourceKind = extracted.kind;
    title = String(form.get("title") || "").trim();
    chapterTitle = String(form.get("chapterTitle") || "").trim();
  } else {
    let body: { title?: string; chapterTitle?: string; content?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
    }
    content = body.content || "";
    title = (body.title || "").trim();
    chapterTitle = (body.chapterTitle || "").trim();
  }

  if (content.trim().length < 2) return NextResponse.json({ error: "원고를 두 글자 이상 입력하세요." }, { status: 400 });
  if (content.length > MAX_MANUSCRIPT_CHARS) {
    return NextResponse.json({ error: "원고 한 파일은 50만 자까지 저장할 수 있습니다." }, { status: 413 });
  }

  const now = Date.now();
  const suggestions = suggestManuscriptTitles(sourceFilename, content, sourceKind);
  const finalTitle = (title || suggestions.suggestedProjectTitle).slice(0, 120);
  // One file (or one paste) is one chapter. Atlas never guesses episode boundaries;
  // writers split inside the editor if they need to.
  const manuscripts: ManuscriptChapter[] = [{
    id: newId("chapter"),
    title: (chapterTitle || suggestions.suggestedChapterTitle || "1화").slice(0, 120),
    order: 0,
    content,
    version: 1,
    createdAt: now,
    updatedAt: now,
  }];

  const project: Project = {
    id: newId("proj"),
    title: finalTitle,
    topic: finalTitle,
    genre: inferGenre(content.slice(0, 8_000)),
    logline: "가져온 원고에서 시작한 작품입니다.",
    premise: "원고를 계속 집필하고, 필요한 시점에 현재 버전을 분석해 설정집을 만들 수 있습니다.",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts,
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
    overviewStatus: "empty",
  };
  return NextResponse.json({ project: await saveProject(project, auth.actor.userId) }, { status: 201 });
}

export const POST = trackRoute("project.created", handlePOST, {
  responseJson: true,
  ids: ({ responseBody }) => ({ projectId: field(responseBody, "project", "id") }),
  props: ({ request, responseBody }) => {
    const content = String(field(responseBody, "project", "manuscripts", "0", "content") ?? "");
    return {
      mode: "manuscript",
      input: (request.headers.get("content-type") || "").includes("multipart/form-data") ? "file" : "paste",
      chars: content.length,
      episodeHeadings: findEpisodeHeadings(content).length,
      genre: field(responseBody, "project", "genre"),
    };
  },
});
