/* eslint-disable react-hooks/set-state-in-effect */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Conversation = {
  id: string;
  documentId: string;
  createdAt: string;
  updatedAt: string;
  latestMessagePreview: string | null;
};

type Document = {
  id: string;
  name: string;
};

type ConversationsResponse = {
  conversations?: Conversation[];
  totalCount?: number;
  hasMore?: boolean;
  error?: string;
};

export default function ChatHistoryPanel() {
  const router = useRouter();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<Document[]>([]);
  const [newChatDocumentId, setNewChatDocumentId] = useState("");
  const limit = 20;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  useEffect(() => {
    fetch("/api/documents?limit=50", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        setDocuments((data.documents ?? []) as Document[]);
      })
      .catch(() => {});
  }, []);

  const fetchConversations = useCallback(async (nextOffset: number, search: string, append: boolean) => {
    setLoading(true);
    setListError("");
    try {
      const params = new URLSearchParams({ offset: String(nextOffset), limit: String(limit) });
      if (search) params.set("query", search);
      const response = await fetch(`/api/conversations?${params.toString()}`, { credentials: "same-origin" });
      const data = (await response.json()) as ConversationsResponse;
      if (!response.ok) {
        setListError(data.error ?? "Your conversations couldn't be loaded. Please try again.");
        return;
      }
      const loaded = data.conversations ?? [];
      setConversations((current) => (append ? [...current, ...loaded] : loaded));
      setHasMore(Boolean(data.hasMore));
      setOffset(nextOffset + loaded.length);
    } catch {
      setListError("Could not reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchConversations(0, debouncedQuery, false);
  }, [debouncedQuery, fetchConversations]);

  async function deleteConversation(id: string) {
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    setDeletingId(id);
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (response.status === 204) {
        setConversations((current) => current.filter((conversation) => conversation.id !== id));
      } else {
        const data = (await response.json()) as { error?: string };
        setListError(data.error ?? "This conversation couldn't be deleted. Please try again.");
      }
    } catch {
      setListError("Could not reach the server. Check your connection and try again.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section
      id="chat-history"
      className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_12px_36px_-32px_rgba(15,23,42,0.35)] sm:p-7"
      aria-labelledby="chat-history-heading"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="chat-history-heading" className="text-sm font-semibold tracking-tight text-slate-900">
            Chat History
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Review and manage your saved document conversations.
          </p>
        </div>
        <label className="sr-only" htmlFor="conversation-search">
          Search conversations
        </label>
        <input
          id="conversation-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search conversations"
          className="form-field min-w-0 sm:w-72"
        />
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="sr-only" htmlFor="new-chat-document">
          Select document for new chat
        </label>
        <select
          id="new-chat-document"
          className="form-field min-w-0 sm:w-64"
          value={newChatDocumentId}
          onChange={(event) => setNewChatDocumentId(event.target.value)}
        >
          <option value="">Select document</option>
          {documents.map((document) => (
            <option key={document.id} value={document.id}>
              {document.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!newChatDocumentId}
          onClick={() => {
            if (newChatDocumentId) router.push(`/documents/${encodeURIComponent(newChatDocumentId)}`);
          }}
          className="secondary-button px-4"
        >
          New Chat
        </button>
      </div>

      {listError ? (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700" role="alert">
          {listError}
        </p>
      ) : null}

      {loading && conversations.length === 0 ? (
        <p className="mt-5 text-sm text-muted" role="status" aria-live="polite">
          Loading conversations...
        </p>
      ) : null}

      {!loading && conversations.length === 0 ? (
        <div className="mt-5 rounded-xl bg-slate-50/80 p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            {debouncedQuery ? "No matching conversations" : "No conversations yet"}
          </h3>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-slate-600">
            {debouncedQuery
              ? "Try a different search term."
              : "Ask questions from any document page. Saved conversation history will appear here."}
          </p>
        </div>
      ) : null}

      {conversations.length > 0 ? (
        <ul className="mt-5 space-y-2" aria-label="Conversations">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                onClick={() => router.push(`/documents/${encodeURIComponent(conversation.documentId)}?conversationId=${encodeURIComponent(conversation.id)}`)}
                className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-teal-200"
              >
                <p className="truncate text-sm font-semibold text-slate-900">
                  {conversation.latestMessagePreview ?? "Untitled conversation"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Updated {new Date(conversation.updatedAt).toLocaleString()}
                </p>
              </button>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => void deleteConversation(conversation.id)}
                  disabled={deletingId === conversation.id}
                  className="text-xs font-medium text-red-700 hover:underline disabled:opacity-50"
                >
                  {deletingId === conversation.id ? "Deleting..." : "Delete"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {hasMore ? (
        <div className="mt-5">
          <button
            type="button"
            onClick={() => void fetchConversations(offset, debouncedQuery, true)}
            disabled={loading}
            className="secondary-button px-4"
          >
            {loading ? "Loading..." : "Load more"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
