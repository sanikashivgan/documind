import { NextRequest } from "next/server";

import { createMessagesHandler } from "@/lib/documents/messages-handler";
import { createClient as createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const supabase = await createSupabaseServerClient();
  const handler = createMessagesHandler({
    supabase,
    fetch: globalThis.fetch,
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    geminiApiKey: process.env.GEMINI_API_KEY,
  });

  return handler(request, context);
}
