import { type NextRequest } from "next/server";
import { createAnswerHandler } from "@/lib/documents/answer-handler";
import { createClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  { params }: RouteContext<"/api/documents/[id]/answer">,
) {
  const handleAnswer = createAnswerHandler({
    supabase: await createClient(),
    fetch: globalThis.fetch,
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    geminiApiKey: process.env.GEMINI_API_KEY,
  });
  return handleAnswer(request, { params });
}
