import { generateDocumentAnswer } from "./answer-handler.ts";
import {
  questionRequestError,
  readQuestionRequest,
} from "./request-body.ts";

const MAX_QUESTION_LENGTH = 500;
const MAX_REQUEST_SIZE = 16 * 1024;

type MessageRecord = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: unknown;
  request_hash: string | null;
  created_at: string;
};

type ConversationRecord = {
  id: string;
  user_id: string;
  document_id: string;
  title: string | null;
  created_at: string;
  updated_at: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SupabaseClient = any;

type MessageHandlerDeps = {
  supabase: SupabaseClient;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  delay: (ms: number) => Promise<void>;
  geminiApiKey: string | undefined;
};

export type MessageSourceMetadata = {
  sourceId: number;
  passage: string;
  sectionTitle: string | null;
  pageNumber: number | null;
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

function normalizeQuestion(question: string): string {
  return question.trim().replace(/\s+/gu, " ").toLowerCase();
}

async function sha256(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function computeRequestHash(
  documentId: string,
  question: string,
): Promise<string> {
  return sha256(`${documentId}:${normalizeQuestion(question)}`);
}

function toMessageResponse(message: MessageRecord) {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    sources: message.sources,
    createdAt: message.created_at,
  };
}

async function findExistingPair(
  supabase: SupabaseClient,
  conversationId: string,
  requestId: string,
): Promise<
  | { type: "none" }
  | { type: "complete"; user: MessageRecord; assistant: MessageRecord }
  | { type: "incomplete" }
  | { type: "error" }
> {
  const { data, error } = await supabase
    .from("chat_messages")
    .select("id, role, content, sources, request_hash, created_at")
    .eq("conversation_id", conversationId)
    .eq("request_id", requestId) as unknown as { data: MessageRecord[] | null; error: unknown };

  if (error || !Array.isArray(data)) {
    return { type: "error" };
  }

  const user = data.find((message) => message.role === "user");
  const assistant = data.find((message) => message.role === "assistant");

  if (user && assistant && data.length === 2) {
    return { type: "complete", user, assistant };
  }

  if (data.length > 0) {
    return { type: "incomplete" };
  }

  return { type: "none" };
}

export function createMessagesHandler(
  deps: MessageHandlerDeps,
): (request: Request, routeContext: { params: Promise<{ id: string }> }) => Promise<Response> {
  return async (request, routeContext) => {
    const { supabase, fetch, delay, geminiApiKey } = deps;

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return jsonResponse(
        { error: "Your session expired. Log in before asking about documents." },
        401,
      );
    }

    const parsedRequest = await readQuestionRequest(request, MAX_REQUEST_SIZE);
    if (!parsedRequest.ok) {
      const requestError = questionRequestError(parsedRequest.reason, "question");
      return jsonResponse({ error: requestError.message }, requestError.status);
    }

    const body = parsedRequest.body;
    if (typeof body !== "object" || body === null) {
      return jsonResponse({ error: "Enter a question before asking AI." }, 400);
    }

    const question = "question" in body ? body.question : null;
    const clientRequestId = "clientRequestId" in body ? body.clientRequestId : null;
    const conversationId = "conversationId" in body ? body.conversationId : null;

    if (typeof question !== "string" || !question.trim()) {
      return jsonResponse({ error: "Enter a question before asking AI." }, 400);
    }

    if (question.length > MAX_QUESTION_LENGTH) {
      return jsonResponse(
        { error: `Questions must be ${MAX_QUESTION_LENGTH} characters or fewer.` },
        400,
      );
    }

    if (typeof clientRequestId !== "string" || !isUuid(clientRequestId)) {
      return jsonResponse({ error: "A valid client request ID is required." }, 400);
    }

    if (conversationId !== null && (typeof conversationId !== "string" || !isUuid(conversationId))) {
      return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    }

    const { id: documentId } = await (routeContext.params as Promise<{ id: string }>);

    const { data: documentData, error: documentError } = await supabase
      .from("documents")
      .select("id, extracted_text")
      .eq("id", documentId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (documentError) {
      return jsonResponse({ error: "This document couldn't be loaded. Please try again." }, 500);
    }

    if (!documentData) {
      return jsonResponse({ error: "Document not found." }, 404);
    }

    const document = documentData as { id: string; extracted_text: string };

    let conversation: ConversationRecord | null = null;

    if (conversationId) {
      const { data: conversationData, error: conversationError } = await supabase
        .from("conversations")
        .select("id, user_id, document_id, title, created_at, updated_at")
        .eq("id", conversationId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (conversationError) {
        return jsonResponse({ error: "This conversation couldn't be loaded. Please try again." }, 500);
      }

      if (!conversationData || (conversationData as ConversationRecord).document_id !== documentId) {
        return jsonResponse({ error: "Conversation not found." }, 404);
      }

      conversation = conversationData as ConversationRecord;
    } else {
      const { data: existingConversationData, error: existingConversationError } = await supabase
        .from("conversations")
        .select("id, user_id, document_id, title, created_at, updated_at")
        .eq("user_id", user.id)
        .eq("document_id", documentId)
        .eq("request_id", clientRequestId)
        .maybeSingle();

      if (existingConversationError) {
        return jsonResponse({ error: "This conversation couldn't be loaded. Please try again." }, 500);
      }

      if (existingConversationData) {
        conversation = existingConversationData as ConversationRecord;
      }
    }

    const targetDocumentId = conversation?.document_id ?? documentId;
    const requestHashValue = await computeRequestHash(targetDocumentId, question);

    if (conversation) {
      const existingPair = await findExistingPair(supabase, conversation.id, clientRequestId);

      if (existingPair.type === "error") {
        return jsonResponse({ error: "The conversation couldn't be loaded. Please try again." }, 500);
      }

      if (existingPair.type === "incomplete") {
        return jsonResponse({ error: "Incomplete chat message pair." }, 409);
      }

      if (existingPair.type === "complete") {
        const existingUser = existingPair.user;
        const existingAssistant = existingPair.assistant;

        if (existingUser.content !== question) {
          return jsonResponse({ error: "Request ID reused with different payload." }, 409);
        }

        if (existingUser.request_hash !== null && existingUser.request_hash !== requestHashValue) {
          return jsonResponse({ error: "Request ID reused with different payload." }, 409);
        }

        return jsonResponse({
          conversation: {
            id: conversation.id,
            documentId: conversation.document_id,
            title: conversation.title,
            createdAt: conversation.created_at,
            updatedAt: conversation.updated_at,
          },
          userMessage: toMessageResponse(existingUser),
          assistantMessage: toMessageResponse(existingAssistant),
          answer: existingAssistant.content,
          sources: existingAssistant.sources ?? [],
        });
      }
    }

    if (!geminiApiKey) {
      return jsonResponse(
        {
          error:
            "AI answers are not configured. Add GEMINI_API_KEY to .env.local, restart the dev server, or use Search passages as a fallback.",
        },
        503,
      );
    }

    let generated;
    try {
      generated = await generateDocumentAnswer(
        { fetch, delay, geminiApiKey },
        document.extracted_text,
        question,
      );
    } catch (error) {
      const answerError = error as { message?: string; status?: number };
      return jsonResponse(
        { error: answerError.message ?? "The AI provider couldn't complete this request. Please try again or use Search passages." },
        answerError.status ?? 502,
      );
    }

    const sourceMetadata: MessageSourceMetadata[] = generated.sources.map((source) => ({
      sourceId: source.sourceId,
      passage: source.passage,
      sectionTitle: source.sectionTitle,
      pageNumber: source.pageNumber,
    }));

    const rpcName = conversation
      ? "append_chat_message_pair"
      : "create_conversation_with_messages";

    const rpcArgs = conversation
      ? {
          p_conversation_id: conversation.id,
          p_user_content: question,
          p_assistant_content: generated.answer,
          p_assistant_sources: sourceMetadata,
          p_client_request_id: clientRequestId,
          p_request_hash: requestHashValue,
        }
      : {
          p_document_id: documentId,
          p_title: null,
          p_user_content: question,
          p_assistant_content: generated.answer,
          p_assistant_sources: sourceMetadata,
          p_client_request_id: clientRequestId,
          p_request_hash: requestHashValue,
        };

    const { data: rpcData, error: rpcError } = await supabase.rpc(rpcName, rpcArgs);

    if (rpcError) {
      if (rpcError.code === "23505") {
        const retryConversation = conversation ?? (await (async () => {
          const { data, error: lookupError } = await supabase
            .from("conversations")
            .select("id, user_id, document_id, title, created_at, updated_at")
            .eq("user_id", user.id)
            .eq("document_id", documentId)
            .eq("request_id", clientRequestId)
            .maybeSingle();

          if (lookupError) {
            return null;
          }

          return data as ConversationRecord | null;
        })());


        if (retryConversation) {
          const retryPair = await findExistingPair(supabase, retryConversation.id, clientRequestId);

        if (retryPair.type === "error") {
          return jsonResponse({ error: "The conversation couldn't be loaded. Please try again." }, 500);
        }

        if (retryPair.type === "complete") {
          const retryUser = retryPair.user;
          const retryAssistant = retryPair.assistant;

          if (retryUser.content !== question) {
            return jsonResponse({ error: "Request ID reused with different payload." }, 409);
          }

          if (retryUser.request_hash !== null && retryUser.request_hash !== requestHashValue) {
            return jsonResponse({ error: "Request ID reused with different payload." }, 409);
          }

          return jsonResponse({
                conversation: {
                  id: retryConversation.id,
                  documentId: retryConversation.document_id,
                  title: retryConversation.title,
                  createdAt: retryConversation.created_at,
                  updatedAt: retryConversation.updated_at,
                },
                userMessage: toMessageResponse(retryUser),
                assistantMessage: toMessageResponse(retryAssistant),
                answer: retryAssistant.content,
                sources: retryAssistant.sources ?? [],
              });
            }

            if (retryPair.type === "incomplete") {
              return jsonResponse({ error: "Incomplete chat message pair." }, 409);
            }
          }

          return jsonResponse({ error: "Request ID reused with different payload." }, 409);
        }

      if (
        process.env.NODE_ENV !== "production" &&
        rpcError.code !== "23505"
      ) {
        console.error("DocuMind chat message RPC failed", {
          code: rpcError.code,
          message: rpcError.message,
          details: rpcError.details,
          hint: rpcError.hint,
        });
      }

      return jsonResponse({ error: "The conversation couldn't be saved. Please try again." }, 500);
    }

    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;

    if (!row) {
      return jsonResponse({ error: "The conversation couldn't be saved. Please try again." }, 500);
    }

    const rpcRow = row as {
      conversation_id: string;
      conversation_user_id: string;
      conversation_document_id: string;
      conversation_title: string | null;
      conversation_created_at: string;
      conversation_updated_at: string;
      user_message_id: string;
      user_message_content: string;
      user_message_created_at: string;
      assistant_message_id: string;
      assistant_message_content: string;
      assistant_message_sources: unknown;
      assistant_message_created_at: string;
    };

    return jsonResponse({
      conversation: {
        id: rpcRow.conversation_id,
        documentId: rpcRow.conversation_document_id,
        title: rpcRow.conversation_title,
        createdAt: rpcRow.conversation_created_at,
        updatedAt: rpcRow.conversation_updated_at,
      },
      userMessage: {
        id: rpcRow.user_message_id,
        role: "user",
        content: rpcRow.user_message_content,
        sources: null,
        createdAt: rpcRow.user_message_created_at,
      },
      assistantMessage: {
        id: rpcRow.assistant_message_id,
        role: "assistant",
        content: rpcRow.assistant_message_content,
        sources: rpcRow.assistant_message_sources,
        createdAt: rpcRow.assistant_message_created_at,
      },
      answer: rpcRow.assistant_message_content,
      sources: rpcRow.assistant_message_sources ?? [],
    });
  };
}
