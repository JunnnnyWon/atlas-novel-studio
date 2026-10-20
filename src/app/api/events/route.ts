import { handleClientEvents } from "@/lib/atlas-event-intake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleClientEvents(request);
}
