import { NextResponse } from "next/server";
import { hasLlm } from "@/lib/atlas2/llm";
import { advertisedStudioRoute, firstAvailableChatCall, studioTaskChain } from "@/lib/atlas2/models";
import { EMBEDDING_MODEL, hasEmbeddings } from "@/lib/atlas2/embeddings";
import { requireAtlas2Actor } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  const extract = firstAvailableChatCall(studioTaskChain("extract"));
  return NextResponse.json({
    llm: hasLlm(),
    model: extract?.id || advertisedStudioRoute("extract").primary.id,
    provider: extract?.provider || (hasLlm() ? advertisedStudioRoute("extract").primary.provider : "local"),
    embeddings: hasEmbeddings(),
    embeddingModel: hasEmbeddings() ? EMBEDDING_MODEL : null,
    routes: {
      extract: advertisedStudioRoute("extract").primary.id,
      context: advertisedStudioRoute("context").primary.id,
      review: advertisedStudioRoute("review").primary.id,
      overview: advertisedStudioRoute("overview").primary.id,
      genesis: advertisedStudioRoute("genesis").primary.id,
      assist: advertisedStudioRoute("assist").primary.id,
    },
  });
}
