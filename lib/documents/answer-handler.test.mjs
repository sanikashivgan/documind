import assert from "node:assert/strict";
import test from "node:test";
import { createAnswerHandler } from "./answer-handler.ts";

const TEST_DOC_ID = "doc-123";
const TEST_USER_ID = "user-456";
const TEST_DOC_TEXT = `[Page 1]
Test Section
The quick brown fox jumps over the lazy dog.`;

function createMockSupabase(options) {
  const eqCalls = [];

  const maybeSingle = async () => ({
    data: options.documentData,
    error: options.documentError,
  });

  const eq = (column, value) => {
    eqCalls.push({ column, value });
    return { eq, maybeSingle };
  };

  const select = () => ({ eq });
  const from = () => ({ select });

  const supabase = {
    auth: {
      getUser: async () => ({
        data: { user: options.user },
        error: options.authError,
      }),
    },
    from,
  };

  return { supabase, eqCalls };
}

function createMockFetch(handler) {
  let callCount = 0;
  const fn = async (url, init) => {
    callCount += 1;
    const result = handler(url, init);
    return result instanceof Promise ? result : Promise.resolve(result);
  };
  Object.defineProperty(fn, "callCount", {
    get: () => callCount,
    enumerable: true,
  });
  return fn;
}

const immediateDelay = async () => {
  return;
};

function createRequest(body, contentType = "application/json") {
  return new Request("http://localhost/api/documents/doc-123/answer", {
    method: "POST",
    headers: { "content-type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const params = Promise.resolve({ id: TEST_DOC_ID });
const context = { params };

test("401 when unauthenticated", async () => {
  const { supabase } = createMockSupabase({
    user: null,
    authError: null,
    documentData: null,
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "test" }), context);
  assert.equal(response.status, 401);
  const json = await response.json();
  assert.equal(json.error, "Your session expired. Log in before asking about documents.");
});

test("404 when document not found", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: null,
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "test" }), context);
  assert.equal(response.status, 404);
  const json = await response.json();
  assert.equal(json.error, "Document not found.");
});

test("400 when question is empty", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "" }), context);
  assert.equal(response.status, 400);
});

test("400 when question is missing", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({}), context);
  assert.equal(response.status, 400);
});

test("400 when question exceeds 500 characters", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "x".repeat(501) }), context);
  assert.equal(response.status, 400);
});

test("400 when JSON is malformed", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const request = new Request("http://localhost/api/documents/doc-123/answer", {
    method: "POST",
    body: "{invalid",
  });
  const response = await handler(request, context);
  assert.equal(response.status, 400);
});

test("413 when request body is oversized", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const request = new Request("http://localhost/api/documents/doc-123/answer", {
    method: "POST",
    body: JSON.stringify({ question: "x".repeat(20000) }),
  });
  const response = await handler(request, context);
  assert.equal(response.status, 413);
});

test("500 when database error occurs", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: null,
    documentError: new Error("DB connection failed"),
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "test" }), context);
  assert.equal(response.status, 500);
});

test("503 when GEMINI_API_KEY is missing", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: undefined,
  });
  const response = await handler(createRequest({ question: "test" }), context);
  assert.equal(response.status, 503);
});

test("200 unsupported answer when retrieval returns no passages", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: "unrelated content with no matching terms" },
    documentError: null,
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: createMockFetch(() => new Response("{}", { status: 200 })),
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps" }), context);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.answer, "I couldn't find enough information in this document to answer that question.");
  assert.deepEqual(json.sources, []);
});

test("200 valid grounded answer with claims and sources", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [{ text: "The quick brown fox jumps over the lazy dog.", sourceId: 1 }] }) }] } }],
      }),
      { status: 200 },
    ),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.ok(json.answer.includes("The quick brown fox jumps over the lazy dog."));
  assert.equal(json.sources.length, 1);
  assert.equal(json.sources[0].passage, "Test Section The quick brown fox jumps over the lazy dog.");
});

test("invalid source ID is rejected", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [{ text: "The quick brown fox jumps over the lazy dog.", sourceId: 999 }] }) }] } }],
      }),
      { status: 200 },
    ),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.answer, "I couldn't find enough information in this document to answer that question.");
  assert.deepEqual(json.sources, []);
});

test("unsupported claim is rejected", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [{ text: "The quick brown fox flies.", sourceId: 1 }] }) }] } }],
      }),
      { status: 200 },
    ),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 200);
  const json = await response.json();
  assert.equal(json.answer, "I couldn't find enough information in this document to answer that question.");
  assert.deepEqual(json.sources, []);
});

test("502 when Gemini returns malformed JSON", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response("not valid json", { status: 200 }),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 502);
});

test("504 when Gemini request times out", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const timeoutError = new Error("The operation timed out.");
  timeoutError.name = "TimeoutError";
  const mockFetch = createMockFetch(() => {
    throw timeoutError;
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 504);
});

test("502 when Gemini connection fails", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() => {
    throw new TypeError("Failed to fetch");
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 502);
});

test("429 retries then succeeds", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  let callCount = 0;
  const mockFetch = createMockFetch(() => {
    callCount += 1;
    if (callCount <= 2) {
      return new Response(JSON.stringify({ error: "rate limited" }), { status: 429 });
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [] }) }] } }],
      }),
      { status: 200 },
    );
  });
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 200);
  assert.equal(mockFetch.callCount, 3);
});

test("503 retries then fails", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 503);
  assert.equal(mockFetch.callCount, 3);
});

test("provider 401 returns 502", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 502);
  const json = await response.json();
  assert.ok(json.error.includes("GEMINI_API_KEY"));
});

test("provider 403 returns 502", async () => {
  const { supabase } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  const response = await handler(createRequest({ question: "fox jumps over lazy dog" }), context);
  assert.equal(response.status, 502);
});

test("ownership filter applies eq id and eq user_id in order", async () => {
  const { supabase, eqCalls } = createMockSupabase({
    user: { id: TEST_USER_ID, email: "test@example.com" },
    authError: null,
    documentData: { extracted_text: TEST_DOC_TEXT },
    documentError: null,
  });
  const mockFetch = createMockFetch(() =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ claims: [] }) }] } }],
      }),
      { status: 200 },
    ),
  );
  const handler = createAnswerHandler({
    supabase,
    fetch: mockFetch,
    delay: immediateDelay,
    geminiApiKey: "test-key",
  });
  await handler(createRequest({ question: "fox jumps" }), context);

  assert.equal(eqCalls.length, 2);
  assert.equal(eqCalls[0].column, "id");
  assert.equal(eqCalls[0].value, TEST_DOC_ID);
  assert.equal(eqCalls[1].column, "user_id");
  assert.equal(eqCalls[1].value, TEST_USER_ID);
});
