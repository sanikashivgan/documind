import { NextRequest } from "next/server";

import { createAuthCallbackHandler } from "@/lib/auth/auth-callback";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const handler = createAuthCallbackHandler({ supabase });
  return handler(request);
}
