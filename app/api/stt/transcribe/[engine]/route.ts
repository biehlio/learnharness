import { batchTranscriptionPost } from "@/src/server";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ engine: string }> }) {
 const { engine } = await context.params;
 return batchTranscriptionPost(request, engine);
}
