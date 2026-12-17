import assert from "node:assert/strict";
import test from "node:test";

import {
  createConversationDeleteHandler,
  createConversationMessagesHandler,
  createConversationsListHandler,
} from "./conversation-history.ts";

const USER_A = "user-a";
const CONV_A = "11111111-2222-4333-8444-555555555555";
const CONV_B = "22222222-3333-4444-8555-666666666666";
const DOC_A = "33333333-4444-4555-8666-777777777777";

function createMockSupabase(options = {}) {
  const state = {
    conversations: options.conversations ?? [],
    conversationError: options.conversationError ?? null,
    messages: options.messages ?? [],
    messagesError: options.messagesError ?? null,
    documents: options.documents ?? [],
    documentError: options.documentError ?? null,
    deleteResult: options.deleteResult ?? null,
    deleteError: options.deleteError ?? null,
    totalCount: options.totalCount ?? (options.conversations?.length ?? 0),
  };

  const from = (table) => {
    const filters = { eq: [], in: [], ilike: [] };
    const chain = {
      filters,
      select() {
        return chain;
      },
      eq(column, value) {
        filters.eq.push([column, value]);
        return chain;
      },
      in(column, values) {
        filters.in.push([column, values]);
        return chain;
      },
      ilike(column, value) {
        filters.ilike.push([column, value]);
        return chain;
      },
      order() {
        return chain;
      },
      range() {
        return Promise.resolve({
          data: table === "conversations" ? state.conversations : table === "chat_messages" ? state.messages : state.documents,
          count: state.totalCount,
          error: table === "conversations" ? state.conversationError : table === "chat_messages" ? state.messagesError : state.documentError,
        });
      },
      maybeSingle() {
        if (table === "conversations" && options.conversationSingle !== undefined) {
          return Promise.resolve({ data: options.conversationSingle, error: state.conversationError });
        }
        if (table === "conversations") {
          const row = state.conversations.length > 0 ? state.conversations[0] : null;
          return Promise.resolve({ data: row, error: state.conversationError });
        }
        return Promise.resolve({ data: null, error: null });
      },
      then(resolvePromise, rejectPromise) {
        const result = table === "conversations"
          ? { data: state.conversations, error: state.conversationError, count: state.totalCount }
          : table === "chat_messages"
            ? { data: state.messages, error: state.messagesError }
            : { data: state.documents, error: state.documentError };
        return Promise.resolve(result).then(resolvePromise, rejectPromise);
      },
    };

    if (table === "conversations") {
      chain.delete = () => ({
        eq(column, value) {
          filters.eq.push([column, value]);
          return {
            eq(column2, value2) {
              filters.eq.push([column2, value2]);
              return {
                select() {
                  return {
                    maybeSingle() {
                      return Promise.resolve({ data: state.deleteResult, error: state.deleteError });
                    },
                  };
                },
              };
            },
          };
        },
      });
    }

    return chain;
  };

  return {
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: options.user ?? null }, error: options.authError ?? null }),
      },
      from,
    },
    state,
  };
}

function createRequest(url = "http://localhost/api/conversations") {
  return new Request(url, { method: "GET" });
}

const itemContext = (id) => ({ params: Promise.resolve({ id }) });

test("conversation list 401 when unauthenticated", async () => {
  const { supabase } = createMockSupabase({ user: null });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest());
  assert.equal(response.status, 401);
});

test("conversation list returns only current user's conversations", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversations: [{ id: CONV_A, document_id: DOC_A, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" }],
    messages: [{ conversation_id: CONV_A, content: "hello", created_at: "2026-01-01T00:00:00.000Z" }],
    totalCount: 1,
  });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest());
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.conversations.length, 1);
  assert.equal(json.conversations[0].latestMessagePreview, "hello");
});

test("conversation list search by message content", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversations: [{ id: CONV_A, document_id: DOC_A, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" }],
    messages: [{ conversation_id: CONV_A, content: "launch plan", created_at: "2026-01-01T00:00:00.000Z" }],
    totalCount: 1,
  });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest("http://localhost/api/conversations?query=launch"));
  assert.equal(response.status, 200);
});

test("conversation list search by document name", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversations: [{ id: CONV_A, document_id: DOC_A, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" }],
    documents: [{ id: DOC_A }],
    totalCount: 1,
  });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest("http://localhost/api/conversations?query=report"));
  assert.equal(response.status, 200);
});

test("conversation list pagination invalid parameters", async () => {
  const { supabase } = createMockSupabase({ user: { id: USER_A } });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest("http://localhost/api/conversations?offset=abc&limit=20"));
  assert.equal(response.status, 400);
});

test("conversation list database error", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversationError: new Error("database unavailable"),
  });
  const handler = createConversationsListHandler({ supabase });
  const response = await handler(createRequest());
  assert.equal(response.status, 500);
});

test("conversation messages 401 when unauthenticated", async () => {
  const { supabase } = createMockSupabase({ user: null });
  const handler = createConversationMessagesHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 401);
});

test("conversation messages 404 for non-owned conversation", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversationSingle: null,
  });
  const handler = createConversationMessagesHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_B));
  assert.equal(response.status, 404);
});

test("conversation messages returns chronological order", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversationSingle: { id: CONV_A },
    messages: [
      { id: "m1", role: "user", content: "first", sources: null, created_at: "2026-01-01T00:00:00.000Z" },
      { id: "m2", role: "assistant", content: "second", sources: [], created_at: "2026-01-01T00:01:00.000Z" },
    ],
  });
  const handler = createConversationMessagesHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.messages[0].content, "first");
  assert.equal(json.messages[1].content, "second");
});

test("conversation messages invalid id", async () => {
  const { supabase } = createMockSupabase({ user: { id: USER_A } });
  const handler = createConversationMessagesHandler({ supabase });
  const response = await handler(createRequest(), itemContext("not-a-uuid"));
  assert.equal(response.status, 400);
});

test("conversation messages database error", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    conversationSingle: { id: CONV_A },
    messagesError: new Error("database unavailable"),
  });
  const handler = createConversationMessagesHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 500);
});

test("conversation delete 401 when unauthenticated", async () => {
  const { supabase } = createMockSupabase({ user: null });
  const handler = createConversationDeleteHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 401);
});

test("conversation delete 404 for non-owned conversation", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    deleteResult: null,
  });
  const handler = createConversationDeleteHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_B));
  assert.equal(response.status, 404);
});

test("conversation delete success", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    deleteResult: { id: CONV_A },
  });
  const handler = createConversationDeleteHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 204);
});

test("conversation delete invalid id", async () => {
  const { supabase } = createMockSupabase({ user: { id: USER_A } });
  const handler = createConversationDeleteHandler({ supabase });
  const response = await handler(createRequest(), itemContext("not-a-uuid"));
  assert.equal(response.status, 400);
});

test("conversation delete database error", async () => {
  const { supabase } = createMockSupabase({
    user: { id: USER_A },
    deleteError: new Error("database unavailable"),
  });
  const handler = createConversationDeleteHandler({ supabase });
  const response = await handler(createRequest(), itemContext(CONV_A));
  assert.equal(response.status, 500);
});
