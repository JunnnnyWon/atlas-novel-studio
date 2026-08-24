import { NextResponse } from "next/server";
import { hasLlm } from "@/lib/atlas2/llm";
import { EMBEDDING_MODEL, hasEmbeddings } from "@/lib/atlas2/embeddings";
import { requireAtlas2Actor } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;

  return NextResponse.json({
    llm: hasLlm(),
    model: process.env.ATLAS2_DEEPSEEK_MODEL || "deepseek-chat",
    provider: hasLlm() ? "deepseek" : "local",
    embeddings: hasEmbeddings(),
    embeddingModel: hasEmbeddings() ? EMBEDDING_MODEL : null,
  });
}
