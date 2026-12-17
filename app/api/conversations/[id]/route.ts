import { NextRequest } from "next/server";

import { createConversationDeleteHandler } from "@/lib/conversations/conversation-history";
import { createClient } from "@/lib/supabase/server";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const supabase = await createClient();
  const handler = createConversationDeleteHandler({ supabase });
  return handler(request, context);
}
