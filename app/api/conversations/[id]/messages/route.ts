import { NextRequest } from "next/server";

import { createConversationMessagesHandler } from "@/lib/conversations/conversation-history";
import { createClient } from "@/lib/supabase/server";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const handler = createConversationMessagesHandler({ supabase });
  return handler(request, context);
}
