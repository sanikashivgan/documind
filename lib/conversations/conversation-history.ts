

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
type Deps = {
  supabase: SupabaseClient;
};

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/gu, "\\$&");
}

async function authenticate(supabase: SupabaseClient) {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
}

export function createConversationsListHandler(deps: Deps) {
  return async (request: Request) => {
    const user = await authenticate(deps.supabase);
    if (!user) {
      return jsonResponse({ error: "Your session expired. Log in before loading conversations." }, 401);
    }

    const params = new URL(request.url).searchParams;
    const rawOffset = params.get("offset") ?? "0";
    const rawLimit = params.get("limit") ?? String(DEFAULT_PAGE_SIZE);
    const query = (params.get("query") ?? "").trim();

    if (!/^\d+$/u.test(rawOffset) || !/^\d+$/u.test(rawLimit)) {
      return jsonResponse({ error: "The conversation list request is invalid." }, 400);
    }

    const offset = Number(rawOffset);
    const requestedLimit = Number(rawLimit);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || offset + Math.min(requestedLimit, MAX_PAGE_SIZE) > Number.MAX_SAFE_INTEGER || query.length > 100) {
      return jsonResponse({ error: "The conversation list request is invalid." }, 400);
    }

    const limit = Math.min(requestedLimit, MAX_PAGE_SIZE);

    let conversationIds: string[] | null = null;

    if (query) {
      const term = `%${escapeLike(query)}%`;
      const { data: messageRows, error: messageError } = await deps.supabase
        .from("chat_messages")
        .select("conversation_id")
        .ilike("content", term);

      if (messageError) {
        console.error("Conversation search by message failed:", messageError.message);
        return jsonResponse({ error: "Your conversations couldn't be loaded. Please try again." }, 500);
      }

      const { data: documentRows, error: documentError } = await deps.supabase
        .from("documents")
        .select("id")
        .eq("user_id", user.id)
        .ilike("name", term);

      if (documentError) {
        console.error("Conversation search by document failed:", documentError.message);
        return jsonResponse({ error: "Your conversations couldn't be loaded. Please try again." }, 500);
      }

      const documentIds = (documentRows ?? []).map((row: { id: string }) => row.id);
      let documentConversationIds: string[] = [];
      if (documentIds.length > 0) {
        const { data: documentConversations, error: conversationError } = await deps.supabase
          .from("conversations")
          .select("id")
          .eq("user_id", user.id)
          .in("document_id", documentIds);

        if (conversationError) {
          console.error("Conversation search by document failed:", conversationError.message);
          return jsonResponse({ error: "Your conversations couldn't be loaded. Please try again." }, 500);
        }

        documentConversationIds = (documentConversations ?? []).map((row: { id: string }) => row.id);
      }

      const messageConversationIds = (messageRows ?? []).map((row: { conversation_id: string }) => row.conversation_id);
      conversationIds = Array.from(new Set([...messageConversationIds, ...documentConversationIds]));

      if (conversationIds.length === 0) {
        return jsonResponse({ conversations: [], totalCount: 0, hasMore: false });
      }
    }

    let queryBuilder = deps.supabase
      .from("conversations")
      .select("id, document_id, created_at, updated_at", { count: "exact" })
      .eq("user_id", user.id);

    if (conversationIds) {
      queryBuilder = queryBuilder.in("id", conversationIds);
    }

    const { data: conversations, count, error } = await queryBuilder
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error("Conversation list query failed:", error.message);
      return jsonResponse({ error: "Your conversations couldn't be loaded. Please try again." }, 500);
    }

    const loadedConversations = conversations ?? [];
    const ids = loadedConversations.map((conversation: { id: string }) => conversation.id);

    const previewById = new Map<string, string>();
    if (ids.length > 0) {
      const { data: previewRows, error: previewError } = await deps.supabase
        .from("chat_messages")
        .select("conversation_id, content, created_at")
        .in("conversation_id", ids)
        .order("created_at", { ascending: false });

      if (previewError) {
        console.error("Conversation preview query failed:", previewError.message);
        return jsonResponse({ error: "Your conversations couldn't be loaded. Please try again." }, 500);
      }

      for (const row of previewRows ?? []) {
        if (!previewById.has(row.conversation_id)) {
          previewById.set(row.conversation_id, row.content);
        }
      }
    }

    const totalCount = count ?? 0;
    return jsonResponse({
      conversations: loadedConversations.map((conversation: { id: string; document_id: string; created_at: string; updated_at: string }) => ({
        id: conversation.id,
        documentId: conversation.document_id,
        createdAt: conversation.created_at,
        updatedAt: conversation.updated_at,
        latestMessagePreview: previewById.get(conversation.id) ?? null,
      })),
      totalCount,
      hasMore: offset + loadedConversations.length < totalCount,
    });
  };
}

export function createConversationMessagesHandler(deps: Deps) {
  return async (request: Request, routeContext: { params: Promise<{ id: string }> }) => {
    const user = await authenticate(deps.supabase);
    if (!user) {
      return jsonResponse({ error: "Your session expired. Log in before loading messages." }, 401);
    }

    const { id } = await (routeContext.params as Promise<{ id: string }>);
    if (!isUuid(id)) {
      return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    }

    const { data: conversation, error: conversationError } = await deps.supabase
      .from("conversations")
      .select("id")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (conversationError) {
      console.error("Conversation lookup failed:", conversationError.message);
      return jsonResponse({ error: "This conversation couldn't be loaded. Please try again." }, 500);
    }

    if (!conversation) {
      return jsonResponse({ error: "Conversation not found." }, 404);
    }

    const { data: messages, error: messagesError } = await deps.supabase
      .from("chat_messages")
      .select("id, role, content, sources, created_at")
      .eq("conversation_id", id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    if (messagesError) {
      console.error("Conversation messages query failed:", messagesError.message);
      return jsonResponse({ error: "This conversation couldn't be loaded. Please try again." }, 500);
    }

    return jsonResponse({
      conversationId: id,
      messages: (messages ?? []).map((message: { id: string; role: string; content: string; sources: unknown; created_at: string }) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        sources: message.sources,
        createdAt: message.created_at,
      })),
    });
  };
}

export function createConversationDeleteHandler(deps: Deps) {
  return async (request: Request, routeContext: { params: Promise<{ id: string }> }) => {
    const user = await authenticate(deps.supabase);
    if (!user) {
      return jsonResponse({ error: "Your session expired. Log in before deleting conversations." }, 401);
    }

    const { id } = await (routeContext.params as Promise<{ id: string }>);
    if (!isUuid(id)) {
      return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    }

    const { data, error } = await deps.supabase
      .from("conversations")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Conversation deletion failed:", error.message);
      return jsonResponse({ error: "This conversation couldn't be deleted. Please try again." }, 500);
    }

    if (!data) {
      return jsonResponse({ error: "Conversation not found." }, 404);
    }

    return new Response(null, { status: 204 });
  };
}
