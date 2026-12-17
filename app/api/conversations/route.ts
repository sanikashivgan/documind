import { NextRequest } from "next/server";

import { createConversationsListHandler } from "@/lib/conversations/conversation-history";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const handler = createConversationsListHandler({ supabase });
  return handler(request);
}
