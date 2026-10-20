import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { manuscriptFormatError } from "@/lib/atlas2/manuscript-formats";
import { extractFailureMessage, manuscriptPreviewWarnings } from "@/lib/atlas2/novel-import";
import {
  extractFile,
  MANUSCRIPT_FILE_PATTERN,
  MAX_MANUSCRIPT_CHARS,
  suggestManuscriptTitles,
} from "@/lib/atlas2/text";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const body = await request.json().catch(() => null) as { content?: unknown } | null;
    const content = typeof body?.content === "string" ? body.content : "";
    if (content.trim().length < 2) {
      return NextResponse.json({ error: "원고를 두 글자 이상 입력하세요." }, { status: 400 });
    }
    if (content.length > MAX_MANUSCRIPT_CHARS) {
      return NextResponse.json({ error: "원고 한 파일은 50만 자까지 저장할 수 있습니다." }, { status: 413 });
    }
    return NextResponse.json({
      kind: "txt",
      filename: "붙여넣은 원고",
      size: Buffer.byteLength(content, "utf8"),
      characterCount: content.length,
      chapterCount: 1,
      ...suggestManuscriptTitles("", content, "txt"),
      warnings: manuscriptPreviewWarnings("txt", content),
    });
  }

  const form = await request.formData();
  const files = form.getAll("file");
  if (files.length !== 1 || !(files[0] instanceof File)) {
    return NextResponse.json({ error: "원고 파일 한 개를 선택하세요." }, { status: 400 });
  }
  const file = files[0];
  if (!MANUSCRIPT_FILE_PATTERN.test(file.name)) {
    return NextResponse.json({ error: manuscriptFormatError(file.name) }, { status: 400 });
  }
  const extracted = extractFile(file.name, Buffer.from(await file.arrayBuffer()));
  if (!extracted.ok) {
    return NextResponse.json({ error: extractFailureMessage(extracted.reason) }, { status: 400 });
  }
  if (extracted.text.trim().length < 2) {
    return NextResponse.json({ error: "원고 내용이 비어 있습니다." }, { status: 400 });
  }
  if (extracted.text.length > MAX_MANUSCRIPT_CHARS) {
    return NextResponse.json({ error: "원고 한 파일은 50만 자까지 저장할 수 있습니다." }, { status: 413 });
  }
  const suggestions = suggestManuscriptTitles(file.name, extracted.text, extracted.kind);
  return NextResponse.json({
    kind: extracted.kind,
    filename: file.name,
    size: file.size,
    characterCount: extracted.text.length,
    chapterCount: 1,
    ...suggestions,
    warnings: manuscriptPreviewWarnings(extracted.kind, extracted.text),
  });
}

export const POST = trackRoute("import.previewed", handlePOST, {
  responseJson: true,
  props: ({ responseBody }) => {
    const warnings = (field<string[]>(responseBody, "warnings") ?? []);
    return {
      kind: field(responseBody, "kind"),
      chars: field(responseBody, "characterCount"),
      bytes: field(responseBody, "size"),
      warnings: warnings.length,
      multiEpisodeWarning: warnings.some((warning) => warning.includes("회차 제목") || warning.includes("한 화 분량")),
      titleSource: field(responseBody, "suggestionSource"),
    };
  },
});
