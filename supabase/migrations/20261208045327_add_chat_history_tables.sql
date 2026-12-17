-- Chat history tables for per-document and global conversation history.

CREATE TABLE public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  title text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (char_length(btrim(content)) > 0),
  sources jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX conversations_user_document_updated_idx
  ON public.conversations (user_id, document_id, updated_at DESC);

CREATE INDEX chat_messages_conversation_created_idx
  ON public.chat_messages (conversation_id, created_at ASC);

CREATE OR REPLACE FUNCTION public.set_conversation_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER conversations_set_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW
  EXECUTE FUNCTION public.set_conversation_updated_at();

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

-- Conversations are owned by the authenticated user.
CREATE POLICY "documind_conversations_select_own"
  ON public.conversations
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "documind_conversations_insert_own"
  ON public.conversations
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.documents AS documents
      WHERE documents.id = document_id
        AND documents.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_conversations_update_own"
  ON public.conversations
  FOR UPDATE
  TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.documents AS documents
      WHERE documents.id = document_id
        AND documents.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_conversations_delete_own"
  ON public.conversations
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "documind_conversations_owner_guard"
  ON public.conversations
  AS RESTRICTIVE
  FOR ALL
  TO public
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- Messages are owned through their parent conversation.
CREATE POLICY "documind_chat_messages_select_own"
  ON public.chat_messages
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_chat_messages_insert_own"
  ON public.chat_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_chat_messages_update_own"
  ON public.chat_messages
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_chat_messages_delete_own"
  ON public.chat_messages
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "documind_chat_messages_owner_guard"
  ON public.chat_messages
  AS RESTRICTIVE
  FOR ALL
  TO public
  USING (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.conversations AS conversations
      WHERE conversations.id = conversation_id
        AND conversations.user_id = (SELECT auth.uid())
    )
  );
