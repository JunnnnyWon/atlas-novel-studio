import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { parseJsonBackup, projectFromBackup } from "@/lib/atlas2/backup";
import { saveProject } from "@/lib/atlas2/store";
import { stripManuscriptBodies } from "@/lib/atlas2/project-view";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const parsed = parseJsonBackup(raw);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const project = await saveProject(projectFromBackup(parsed.backup), auth.actor.userId);
  return NextResponse.json({ project: stripManuscriptBodies(project) }, { status: 201 });
}

export const POST = trackRoute("project.created", handlePOST, {
  responseJson: true,
  ids: ({ responseBody }) => ({ projectId: field(responseBody, "project", "id") }),
  props: ({ responseBody }) => ({ mode: "backup", chapters: lengthOf(field(responseBody, "project", "manuscripts")) }),
});
