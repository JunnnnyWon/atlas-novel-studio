import { NextResponse } from "next/server";
import { getProject } from "@/lib/atlas2/store";
import { DOCX_CONTENT_TYPE, buildContract, renderDocx, renderMarkdown } from "@/lib/atlas2/export";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handleGET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  const url = new URL(request.url);
  const format = url.searchParams.get("format") || "md";
  const contract = buildContract(project);
  const rawName = (project.title || "atlas-submission").slice(0, 40);
  // Content-Disposition `filename` must be Latin-1; Korean goes in filename* only.
  const asciiName =
    rawName.replace(/[^\x20-\x7E]+/g, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) ||
    "atlas-submission";
  const utf8Name = encodeURIComponent(rawName);
  const disposition = (ext: string) =>
    `attachment; filename="${asciiName}.${ext}"; filename*=UTF-8''${utf8Name}.${ext}`;

  if (format === "docx") {
    const body = renderDocx(contract);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": DOCX_CONTENT_TYPE,
        "Content-Disposition": disposition("docx"),
      },
    });
  }
  if (format === "json") {
    return NextResponse.json({ contract });
  }
  const markdown = renderMarkdown(contract);
  return new NextResponse(markdown, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Disposition": disposition("md"),
    },
  });
}

export const GET = trackRoute("export.created", handleGET, {
  props: ({ url }) => ({ format: url.searchParams.get("format") || "md", route: "quick" }),
});
