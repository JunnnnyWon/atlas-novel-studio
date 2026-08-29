import { NextResponse } from "next/server";
import { requireAtlas2Project, guardAtlas2MutationOrigin } from "@/lib/atlas2/access";
import {
  DOCX_CONTENT_TYPE,
  buildContract,
  buildJsonBackup,
  renderDocx,
  renderMarkdown,
  unverifiedCanonCount,
  type ExportOptions,
} from "@/lib/atlas2/export";
import { getProject } from "@/lib/atlas2/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function disposition(projectTitle: string, ext: string) {
  const rawName = (projectTitle || "atlas-submission").slice(0, 40);
  const asciiName =
    rawName.replace(/[^\x20-\x7E]+/g, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) ||
    "atlas-submission";
  return `attachment; filename="${asciiName}.${ext}"; filename*=UTF-8''${encodeURIComponent(rawName)}.${ext}`;
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  let body: ExportOptions & { format?: "md" | "docx" | "json"; includeUnverifiedCanon?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const unverified = unverifiedCanonCount(project);
  if (unverified > 0 && body.includeUnverifiedCanon === undefined) {
    return NextResponse.json({
      warning: "needs_revalidation",
      unverifiedCount: unverified,
      error: "확인이 끝나지 않은 설정이 있습니다. 포함할지 선택하세요.",
    }, { status: 409 });
  }
  const options: ExportOptions = {
    manuscripts: body.manuscripts !== false,
    chapterIds: body.chapterIds,
    includeUnverifiedCanon: Boolean(body.includeUnverifiedCanon),
  };
  const format = body.format || "docx";
  if (format === "json" || body.jsonBackup) {
    return NextResponse.json(buildJsonBackup(project), {
      headers: { "Content-Disposition": disposition(project.title, "json") },
    });
  }
  const contract = buildContract(project, undefined, options);
  if (format === "md") {
    return new NextResponse(renderMarkdown(contract), {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": disposition(project.title, "md"),
      },
    });
  }
  const docx = renderDocx(contract);
  return new NextResponse(new Uint8Array(docx), {
    headers: {
      "Content-Type": DOCX_CONTENT_TYPE,
      "Content-Disposition": disposition(project.title, "docx"),
    },
  });
}
