import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import {
  generateExportMarkdownContract,
  isExportPlatformPresetId,
  mergeWorkspaceProject,
  type ExportPackageOptions
} from "@/lib/atlas-engine";
import { renderExportDocument, type ExportDocumentFormat } from "@/lib/atlas-document-renderer";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

function requestedFormat(request: Request): ExportDocumentFormat | undefined {
  const format = new URL(request.url).searchParams.get("format");
  return format === "pdf" || format === "docx" ? format : undefined;
}

function requestedPlatformPresetId(value: unknown): ExportPackageOptions["platformPresetId"] {
  return isExportPlatformPresetId(value) ? value : undefined;
}

async function exportProject(request: Request, options: ExportPackageOptions = {}) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const project = mergeWorkspaceProject(
    await storage.readWorkspacePatch(workspace.workspacePath, workspaceStorageScope(workspace))
  );
  const url = new URL(request.url);
  const platformPresetId = options.platformPresetId
    ?? requestedPlatformPresetId(url.searchParams.get("platformPresetId") ?? url.searchParams.get("platform"));
  const contract = generateExportMarkdownContract(project, {
    selectedDraft: options.selectedDraft,
    platformPresetId
  });
  const binaryFormat = requestedFormat(request);

  if (binaryFormat) {
    const rendered = renderExportDocument(contract, binaryFormat);
    return new Response(new Uint8Array(rendered.body), {
      headers: {
        "Content-Type": rendered.contentType,
        "Content-Disposition": `attachment; filename="${rendered.filename}"`,
        "Content-Length": String(rendered.body.length)
      }
    });
  }

  return NextResponse.json({
    format: contract.format,
    content: contract.markdown,
    contract
  });
}

export async function GET(request: Request) {
  return exportProject(request);
}

export async function POST(request: Request) {
  const payload = (await request.json().catch(() => ({}))) as {
    selectedDraft?: unknown;
    platformPresetId?: unknown;
  };
  return exportProject(request, {
    selectedDraft: typeof payload.selectedDraft === "string" ? payload.selectedDraft : undefined,
    platformPresetId: requestedPlatformPresetId(payload.platformPresetId)
  });
}
