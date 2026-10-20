import { NextResponse } from "next/server";
import { getProject, newId, saveProject } from "@/lib/atlas2/store";
import { runExtract } from "@/lib/atlas2/ai";
import { buildSource, extractFailureMessage, extractFile, MAX_MANUSCRIPT_CHARS, sourceOrdinalFromId } from "@/lib/atlas2/text";
import { attachSourceLifecycle } from "@/lib/atlas2/source-lifecycle";
import type { Source, SourceKind } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Accepts either JSON { label, text } for pasted material, or multipart form
// with a `file` field for .txt/.md/.docx/.pdf/.hwpx upload. Adds the source, extracts
// canon candidates (LLM with deterministic fallback), and returns both.
async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  let label = "작가 자료";
  let text = "";
  let kind: SourceKind = "paste";

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "업로드할 파일이 없습니다." }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const extracted = extractFile(file.name, buffer);
    if (!extracted.ok) {
      return NextResponse.json(
        { error: extractFailureMessage(extracted.reason) },
        { status: 400 }
      );
    }
    label = (form.get("label") as string) || file.name;
    text = extracted.text;
    kind = extracted.kind;
  } else {
    let body: { label?: string; text?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
    }
    label = (body.label || "붙여넣은 자료").trim();
    text = (body.text || "").trim();
    kind = "paste";
  }

  if (text.trim().length < 4) {
    return NextResponse.json({ error: "자료 내용이 너무 짧습니다." }, { status: 400 });
  }
  if (text.length > MAX_MANUSCRIPT_CHARS) {
    return NextResponse.json({ error: "자료 하나는 50만 자까지입니다." }, { status: 413 });
  }

  const sourceId = newId("src");
  const source: Source = attachSourceLifecycle(buildSource({
    id: sourceId,
    ordinal: sourceOrdinalFromId(sourceId),
    label,
    kind,
    text,
    createdAt: Date.now(),
  }));
  project.sources.push(source);

  const extraction = await runExtract(project, source);
  project.candidates.push(...extraction.candidates);
  const saved = await saveProject(project, auth.actor.userId);

  return NextResponse.json({
    project: saved,
    source,
    candidates: extraction.candidates,
    provider: extraction.provider,
    fallback: extraction.fallback,
    fallbackReason: extraction.fallbackReason,
  });
}

export const POST = trackRoute("source.ingested", handlePOST);
