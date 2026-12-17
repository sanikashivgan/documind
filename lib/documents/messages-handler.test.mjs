import assert from "node:assert/strict";
import test from "node:test";

import { computeRequestHash, createMessagesHandler } from "./messages-handler.ts";

const TEST_DOC_ID = "doc-123";
const TEST_USER_ID = "user-456";
const TEST_DOC_TEXT = `[Page 1]
Test Section
The quick brown fox jumps over the lazy dog.`;

function createMockSupabase(options = {}) {
  const state = options.state ?? {};

  const resolveTable = (table, filters) => {
    if (table === "documents") {
      return {
        data: options.documentData ?? null,
        error: options.documentError ?? null,
      };
    }

    if (table === "conversations") {
      if (filters.some(([column]) => column === "request_id")) {
        if (state.conflictHappened) {
          return {
            data: options.retryConversationData ?? null,
            error: options.existingConversationError ?? null,
          };
        }
        return {
          data: options.existingConversationData ?? null,
          error: options.existingConversationError ?? null,
        };
      }

      return {
        data: options.conversationData ?? null,
        error: options.conversationError ?? null,
      };
    }

    if (table === "chat_messages") {
      if (state.conflictHappened) {
        return {
          data: options.retryMessagesData ?? [],
          error: options.messagesError ?? null,
        };
      }
      return {
        data: options.messagesData ?? [],
        error: options.messagesError ?? null,
      };
    }

    return { data: null, error: null };
  };

  const from = (table) => ({
    select: () => {
      const filters = [];
      const chain = {
        eq(column, value) {
          filters.push([column, value]);
          return chain;
        },
        maybeSingle() {
          return Promise.resolve(resolveTable(table, filters));
        },
        then(resolvePromise, rejectPromise) {
          return Promise.resolve(resolveTable(table, filters)).then(
            resolvePromise,
            rejectPromise,
          );
        },
      };
      return chain;
    },
  });

  const rpcCalls = [];
  const rpc = async (name, args) => {
    rpcCalls.push({ name, args });
    if (options.rpcError) {
      if (state.conflictHappened === false && options.rpcError.code === "23505") {
        state.conflictHappened = true;
      }
      return { data: null, error: options.rpcError };
    }
    return options.rpcResult ?? { data: [], error: null };
  };

  return {
    supabase: {
      auth: {
        getUser: async () => ({
          data: { user: options.user ?? null },
          error: options.authError ?? null,
        }),
      },
      from,
      rpc,
    },
    rpcCalls,
    state,
  };
}

function createMockFetch(handler) {
  let callCount = 0;
  const fn = async (url, init) => {
    callCount += 1;
    const result = handler(url, init);
    return result instanceof Promise ? result : Promise.resolve(result);
  };
  Object.defineProperty(fn, "callCount", { get: () => callCount });
  return fn;
}

function createRequest(body) {
  return new Request("http://localhost/api/documents/doc-123/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const context = { params: Promise.resolve({ id: TEST_DOC_ID }) };

test("messages 401 when unauthenticated", async () => {
  const { supabase } = createMockSupabase({ user: null });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({ question: "test", clientRequestId: "11111111-2222-4333-8444-555555555555" }), context);
  assert.equal(response.status, 401);
});

test("messages 404 when document is not owned", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: null,
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({ question: "test", clientRequestId: "11111111-2222-4333-8444-555555555555" }), context);
  assert.equal(response.status, 404);
});

test("messages 400 when client request ID is invalid", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({ question: "test", clientRequestId: "not-a-uuid" }), context);
  assert.equal(response.status, 400);
});

test("messages 400 when conversation ID is invalid", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "test",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
    conversationId: "not-a-uuid",
  }), context);
  assert.equal(response.status, 400);
});

test("messages 404 when conversation document does not match", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    conversationData: { id: "conv-1", user_id: TEST_USER_ID, document_id: "other-doc", title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "test",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
    conversationId: "22222222-3333-4444-8555-666666666666",
  }), context);
  assert.equal(response.status, 404);
});

test("messages 400 on malformed JSON", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const request = new Request("http://localhost/api/documents/doc-123/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{invalid",
  });
  const response = await handler(request, context);
  assert.equal(response.status, 400);
});

test("messages 413 on oversized request body", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const request = new Request("http://localhost/api/documents/doc-123/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "x".repeat(20000) }),
  });
  const response = await handler(request, context);
  assert.equal(response.status, 413);
});

test("messages creates a new conversation through RPC", async () => {
  const { supabase, rpcCalls } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    rpcResult: {
      data: [{
        conversation_id: "conv-new",
        conversation_user_id: TEST_USER_ID,
        conversation_document_id: TEST_DOC_ID,
        conversation_title: null,
        conversation_created_at: "2026-01-01T00:00:00.000Z",
        conversation_updated_at: "2026-01-01T00:00:00.000Z",
        user_message_id: "msg-user",
        user_message_content: "fox jumps",
        user_message_created_at: "2026-01-01T00:00:00.000Z",
        assistant_message_id: "msg-assistant",
        assistant_message_content: "The quick brown fox jumps over the lazy dog.",
        assistant_message_sources: [{ sourceId: 1, sectionTitle: "Test Section", pageNumber: 1 }],
        assistant_message_created_at: "2026-01-01T00:00:00.000Z",
      }],
      error: null,
    },
  });

  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [{ text: "The quick brown fox jumps over the lazy dog.", sourceId: 1 }] }) }] } }],
    }), { status: 200 }),
  );

  const handler = createMessagesHandler({
    supabase,
    fetch: mockFetch,
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 200);
  assert.equal(rpcCalls[0].name, "create_conversation_with_messages");
  const json = await response.json();
  assert.equal(json.answer, "The quick brown fox jumps over the lazy dog.");
});

test("messages appends to an existing conversation", async () => {
  const { supabase, rpcCalls } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    conversationData: { id: "conv-existing", user_id: TEST_USER_ID, document_id: TEST_DOC_ID, title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
    messagesData: [],
    rpcResult: {
      data: [{
        conversation_id: "conv-existing",
        conversation_user_id: TEST_USER_ID,
        conversation_document_id: TEST_DOC_ID,
        conversation_title: null,
        conversation_created_at: "2026-01-01T00:00:00.000Z",
        conversation_updated_at: "2026-01-01T00:00:00.000Z",
        user_message_id: "msg-user-2",
        user_message_content: "lazy dog",
        user_message_created_at: "2026-01-01T00:00:00.000Z",
        assistant_message_id: "msg-assistant-2",
        assistant_message_content: "The quick brown fox jumps over the lazy dog.",
        assistant_message_sources: [{ sourceId: 1, sectionTitle: "Test Section", pageNumber: 1 }],
        assistant_message_created_at: "2026-01-01T00:00:00.000Z",
      }],
      error: null,
    },
  });

  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [{ text: "The quick brown fox jumps over the lazy dog.", sourceId: 1 }] }) }] } }],
    }), { status: 200 }),
  );

  const handler = createMessagesHandler({
    supabase,
    fetch: mockFetch,
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "lazy dog",
    clientRequestId: "22222222-3333-4444-8555-666666666666",
    conversationId: "33333333-4444-4555-8666-777777777777",
  }), context);

  assert.equal(response.status, 200);
  assert.equal(rpcCalls[0].name, "append_chat_message_pair");
  const json = await response.json();
  assert.equal(json.answer, "The quick brown fox jumps over the lazy dog.");
});

test("messages returns stored pair on idempotent retry", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    existingConversationData: { id: "conv-existing", user_id: TEST_USER_ID, document_id: TEST_DOC_ID, title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
    messagesData: [
      { id: "msg-user", role: "user", content: "fox jumps", sources: null, request_hash: await computeRequestHash(TEST_DOC_ID, "fox jumps"), created_at: "2026-01-01T00:00:00.000Z" },
      { id: "msg-assistant", role: "assistant", content: "stored answer", sources: [{ sourceId: 1, sectionTitle: "Test Section", pageNumber: 1 }], request_hash: null, created_at: "2026-01-01T00:00:00.000Z" },
    ],
  });

  const mockFetch = createMockFetch(() => {
    throw new Error("Gemini should not be called");
  });

  const handler = createMessagesHandler({
    supabase,
    fetch: mockFetch,
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 200);
  assert.equal(mockFetch.callCount, 0);
  const json = await response.json();
  assert.equal(json.answer, "stored answer");
});

test("messages returns 409 on request ID payload mismatch", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    existingConversationData: { id: "conv-existing", user_id: TEST_USER_ID, document_id: TEST_DOC_ID, title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
    messagesData: [
      { id: "msg-user", role: "user", content: "different question", sources: null, request_hash: "different-hash", created_at: "2026-01-01T00:00:00.000Z" },
      { id: "msg-assistant", role: "assistant", content: "stored answer", sources: [], request_hash: null, created_at: "2026-01-01T00:00:00.000Z" },
    ],
  });

  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 409);
});

test("messages returns 409 for incomplete message pair", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    existingConversationData: { id: "conv-existing", user_id: TEST_USER_ID, document_id: TEST_DOC_ID, title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
    messagesData: [
      { id: "msg-user", role: "user", content: "fox jumps", sources: null, request_hash: "hash", created_at: "2026-01-01T00:00:00.000Z" },
    ],
  });

  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 409);
});

test("messages 500 when conversation lookup fails", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    conversationError: new Error("database unavailable"),
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
    conversationId: "22222222-3333-4444-8555-666666666666",
  }), context);
  assert.equal(response.status, 500);
});

test("messages returns provider error without persisting when Gemini fails", async () => {
  const { supabase, rpcCalls } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
  });

  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response("unavailable", { status: 503 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 503);
  assert.equal(rpcCalls.length, 0);
});

test("messages returns 500 on non-23505 RPC error", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    rpcError: { message: "database failure", code: "P0001" },
  });
  const handler = createMessagesHandler({
    supabase,
    fetch: createMockFetch(() => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [] }) }] } }],
    }), { status: 200 })),
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 500);
});

test("messages recovers from SQLSTATE 23505", async () => {
  const state = { conflictHappened: false };
  const { supabase } = createMockSupabase({
    state,
    user: { id: TEST_USER_ID },
    documentData: { id: TEST_DOC_ID, extracted_text: TEST_DOC_TEXT },
    rpcError: { message: "duplicate key", code: "23505" },
    retryConversationData: { id: "conv-existing", user_id: TEST_USER_ID, document_id: TEST_DOC_ID, title: null, created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z" },
    retryMessagesData: [
      { id: "msg-user", role: "user", content: "fox jumps", sources: null, request_hash: null, created_at: "2026-01-01T00:00:00.000Z" },
      { id: "msg-assistant", role: "assistant", content: "stored answer", sources: [{ sourceId: 1, sectionTitle: "Test Section", pageNumber: 1 }], request_hash: null, created_at: "2026-01-01T00:00:00.000Z" },
    ],
  });

  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [] }) }] } }],
    }), { status: 200 }),
  );

  const handler = createMessagesHandler({
    supabase,
    fetch: mockFetch,
    delay: async () => {},
    geminiApiKey: "test-key",
  });

  const response = await handler(createRequest({
    question: "fox jumps",
    clientRequestId: "11111111-2222-4333-8444-555555555555",
  }), context);

  assert.equal(response.status, 200);
  assert.equal(mockFetch.callCount, 1);
  const json = await response.json();
  assert.equal(json.answer, "stored answer");
});

test("request hash is stable for first-message retries", async () => {
  const first = await computeRequestHash(TEST_DOC_ID, "  Foo   BAR ");
  const retry = await computeRequestHash(TEST_DOC_ID, "foo bar");
  assert.equal(first, retry);
});
