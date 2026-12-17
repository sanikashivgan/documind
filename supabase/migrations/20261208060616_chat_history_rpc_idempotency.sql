-- Future migration: Chat History RPC idempotency and atomic message writes.
-- This does not modify supabase/migrations/20261208045327_add_chat_history_tables.sql.

ALTER TABLE public.conversations
  ADD COLUMN request_id uuid;

ALTER TABLE public.chat_messages
  ADD COLUMN request_id uuid;

ALTER TABLE public.chat_messages
  ADD COLUMN request_hash text;

CREATE UNIQUE INDEX conversations_user_document_request_unique
  ON public.conversations (user_id, document_id, request_id)
  WHERE request_id IS NOT NULL;

CREATE UNIQUE INDEX chat_messages_conversation_request_role_unique
  ON public.chat_messages (conversation_id, request_id, role)
  WHERE request_id IS NOT NULL;

-- SECURITY INVOKER cannot distinguish RPC writes from direct authenticated
-- table writes. RLS and constraints remain the enforcement layer.

CREATE OR REPLACE FUNCTION public.create_conversation_with_messages(
  p_document_id uuid,
  p_title text,
  p_user_content text,
  p_assistant_content text,
  p_assistant_sources jsonb,
  p_client_request_id uuid,
  p_request_hash text
)
RETURNS TABLE (
  conversation_id uuid,
  conversation_user_id uuid,
  conversation_document_id uuid,
  conversation_title text,
  conversation_created_at timestamptz,
  conversation_updated_at timestamptz,
  user_message_id uuid,
  user_message_content text,
  user_message_created_at timestamptz,
  assistant_message_id uuid,
  assistant_message_content text,
  assistant_message_sources jsonb,
  assistant_message_created_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_conversation_id uuid;
  v_existing_rows_before boolean;
  v_user_inserted integer;
  v_assistant_inserted integer;
  v_user_count bigint;
  v_assistant_count bigint;
  v_existing_hash text;
  v_existing_content text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_client_request_id IS NULL OR p_request_hash IS NULL THEN
    RAISE EXCEPTION 'Client request ID and request hash are required'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(btrim(p_user_content)) = 0
     OR char_length(btrim(p_assistant_content)) = 0 THEN
    RAISE EXCEPTION 'Message content cannot be empty'
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(p_document_id::text),
    hashtext(p_client_request_id::text)
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.documents AS documents
    WHERE documents.id = p_document_id
      AND documents.user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Document not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT conversations.id
  INTO v_conversation_id
  FROM public.conversations AS conversations
  WHERE conversations.user_id = v_user_id
    AND conversations.document_id = p_document_id
    AND conversations.request_id = p_client_request_id
  LIMIT 1;

  IF v_conversation_id IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE messages.role = 'user'),
           count(*) FILTER (WHERE messages.role = 'assistant')
    INTO v_user_count, v_assistant_count
    FROM public.chat_messages AS messages
    WHERE messages.conversation_id = v_conversation_id
      AND messages.request_id = p_client_request_id;

    IF v_user_count <> 1 OR v_assistant_count <> 1 THEN
      RAISE EXCEPTION 'Incomplete chat message pair for request %',
        p_client_request_id
        USING ERRCODE = '23514';
    END IF;

    SELECT messages.request_hash, messages.content
    INTO v_existing_hash, v_existing_content
    FROM public.chat_messages AS messages
    WHERE messages.conversation_id = v_conversation_id
      AND messages.role = 'user'
      AND messages.request_id = p_client_request_id
    LIMIT 1;

    IF v_existing_hash IS DISTINCT FROM p_request_hash
       OR v_existing_content IS DISTINCT FROM p_user_content THEN
      RAISE EXCEPTION 'Request ID reused with different payload'
        USING ERRCODE = '23505';
    END IF;
  ELSE
    INSERT INTO public.conversations (
      user_id,
      document_id,
      title,
      request_id
    )
    VALUES (
      v_user_id,
      p_document_id,
      nullif(btrim(p_title), ''),
      p_client_request_id
    )
    RETURNING id INTO v_conversation_id;

    SELECT EXISTS (
      SELECT 1
      FROM public.chat_messages AS messages
      WHERE messages.conversation_id = v_conversation_id
        AND messages.request_id = p_client_request_id
    )
    INTO v_existing_rows_before;

    IF NOT v_existing_rows_before THEN
      INSERT INTO public.chat_messages (
        conversation_id,
        role,
        content,
        sources,
        request_id,
        request_hash
      )
      VALUES (
        v_conversation_id,
        'user',
        p_user_content,
        NULL,
        p_client_request_id,
        p_request_hash
      )
      ON CONFLICT (conversation_id, request_id, role)
      WHERE request_id IS NOT NULL
      DO NOTHING;

      GET DIAGNOSTICS v_user_inserted = ROW_COUNT;

      INSERT INTO public.chat_messages (
        conversation_id,
        role,
        content,
        sources,
        request_id,
        request_hash
      )
      VALUES (
        v_conversation_id,
        'assistant',
        p_assistant_content,
        p_assistant_sources,
        p_client_request_id,
        NULL
      )
      ON CONFLICT (conversation_id, request_id, role)
      WHERE request_id IS NOT NULL
      DO NOTHING;

      GET DIAGNOSTICS v_assistant_inserted = ROW_COUNT;

      IF v_user_inserted = 0 OR v_assistant_inserted = 0 THEN
        RAISE EXCEPTION 'Concurrent write conflict for request %',
          p_client_request_id
          USING ERRCODE = '23505';
      END IF;
    END IF;

    SELECT count(*) FILTER (WHERE messages.role = 'user'),
           count(*) FILTER (WHERE messages.role = 'assistant')
    INTO v_user_count, v_assistant_count
    FROM public.chat_messages AS messages
    WHERE messages.conversation_id = v_conversation_id
      AND messages.request_id = p_client_request_id;

    IF v_user_count <> 1 OR v_assistant_count <> 1 THEN
      RAISE EXCEPTION 'Incomplete chat message pair for request %',
        p_client_request_id
        USING ERRCODE = '23514';
    END IF;

    SELECT messages.request_hash, messages.content
    INTO v_existing_hash, v_existing_content
    FROM public.chat_messages AS messages
    WHERE messages.conversation_id = v_conversation_id
      AND messages.role = 'user'
      AND messages.request_id = p_client_request_id
    LIMIT 1;

    IF v_existing_hash IS DISTINCT FROM p_request_hash
       OR v_existing_content IS DISTINCT FROM p_user_content THEN
      RAISE EXCEPTION 'Request ID reused with different payload'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  UPDATE public.conversations
  SET updated_at = now()
  WHERE id = v_conversation_id;

  RETURN QUERY
  SELECT
    conversations.id,
    conversations.user_id,
    conversations.document_id,
    conversations.title,
    conversations.created_at,
    conversations.updated_at,
    user_messages.id,
    user_messages.content,
    user_messages.created_at,
    assistant_messages.id,
    assistant_messages.content,
    assistant_messages.sources,
    assistant_messages.created_at
  FROM public.conversations AS conversations
  LEFT JOIN public.chat_messages AS user_messages
    ON user_messages.conversation_id = conversations.id
   AND user_messages.role = 'user'
   AND user_messages.request_id = p_client_request_id
  LEFT JOIN public.chat_messages AS assistant_messages
    ON assistant_messages.conversation_id = conversations.id
   AND assistant_messages.role = 'assistant'
   AND assistant_messages.request_id = p_client_request_id
  WHERE conversations.id = v_conversation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.append_chat_message_pair(
  p_conversation_id uuid,
  p_user_content text,
  p_assistant_content text,
  p_assistant_sources jsonb,
  p_client_request_id uuid,
  p_request_hash text
)
RETURNS TABLE (
  conversation_id uuid,
  conversation_user_id uuid,
  conversation_document_id uuid,
  conversation_title text,
  conversation_created_at timestamptz,
  conversation_updated_at timestamptz,
  user_message_id uuid,
  user_message_content text,
  user_message_created_at timestamptz,
  assistant_message_id uuid,
  assistant_message_content text,
  assistant_message_sources jsonb,
  assistant_message_created_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing_rows_before boolean;
  v_user_inserted integer;
  v_assistant_inserted integer;
  v_user_count bigint;
  v_assistant_count bigint;
  v_existing_hash text;
  v_existing_content text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_client_request_id IS NULL OR p_request_hash IS NULL THEN
    RAISE EXCEPTION 'Client request ID and request hash are required'
      USING ERRCODE = '22023';
  END IF;

  IF char_length(btrim(p_user_content)) = 0
     OR char_length(btrim(p_assistant_content)) = 0 THEN
    RAISE EXCEPTION 'Message content cannot be empty'
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(p_conversation_id::text),
    hashtext(p_client_request_id::text)
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.conversations AS conversations
    WHERE conversations.id = p_conversation_id
      AND conversations.user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.chat_messages AS messages
    WHERE messages.conversation_id = p_conversation_id
      AND messages.request_id = p_client_request_id
  )
  INTO v_existing_rows_before;

  IF NOT v_existing_rows_before THEN
    INSERT INTO public.chat_messages (
      conversation_id,
      role,
      content,
      sources,
      request_id,
      request_hash
    )
    VALUES (
      p_conversation_id,
      'user',
      p_user_content,
      NULL,
      p_client_request_id,
      p_request_hash
    )
    ON CONFLICT (conversation_id, request_id, role)
    WHERE request_id IS NOT NULL
    DO NOTHING;

    GET DIAGNOSTICS v_user_inserted = ROW_COUNT;

    INSERT INTO public.chat_messages (
      conversation_id,
      role,
      content,
      sources,
      request_id,
      request_hash
    )
    VALUES (
      p_conversation_id,
      'assistant',
      p_assistant_content,
      p_assistant_sources,
      p_client_request_id,
      NULL
    )
    ON CONFLICT (conversation_id, request_id, role)
    WHERE request_id IS NOT NULL
    DO NOTHING;

    GET DIAGNOSTICS v_assistant_inserted = ROW_COUNT;

    IF v_user_inserted = 0 OR v_assistant_inserted = 0 THEN
      RAISE EXCEPTION 'Concurrent write conflict for request %',
        p_client_request_id
        USING ERRCODE = '23505';
    END IF;
  END IF;

  SELECT count(*) FILTER (WHERE messages.role = 'user'),
         count(*) FILTER (WHERE messages.role = 'assistant')
  INTO v_user_count, v_assistant_count
  FROM public.chat_messages AS messages
  WHERE messages.conversation_id = p_conversation_id
    AND messages.request_id = p_client_request_id;

  IF v_user_count <> 1 OR v_assistant_count <> 1 THEN
    RAISE EXCEPTION 'Incomplete chat message pair for request %',
      p_client_request_id
      USING ERRCODE = '23514';
  END IF;

  SELECT messages.request_hash, messages.content
  INTO v_existing_hash, v_existing_content
  FROM public.chat_messages AS messages
  WHERE messages.conversation_id = p_conversation_id
    AND messages.role = 'user'
    AND messages.request_id = p_client_request_id
  LIMIT 1;

  IF v_existing_hash IS DISTINCT FROM p_request_hash
     OR v_existing_content IS DISTINCT FROM p_user_content THEN
    RAISE EXCEPTION 'Request ID reused with different payload'
      USING ERRCODE = '23505';
  END IF;

  UPDATE public.conversations
  SET updated_at = now()
  WHERE id = p_conversation_id;

  RETURN QUERY
  SELECT
    conversations.id,
    conversations.user_id,
    conversations.document_id,
    conversations.title,
    conversations.created_at,
    conversations.updated_at,
    user_messages.id,
    user_messages.content,
    user_messages.created_at,
    assistant_messages.id,
    assistant_messages.content,
    assistant_messages.sources,
    assistant_messages.created_at
  FROM public.conversations AS conversations
  LEFT JOIN public.chat_messages AS user_messages
    ON user_messages.conversation_id = conversations.id
   AND user_messages.role = 'user'
   AND user_messages.request_id = p_client_request_id
  LEFT JOIN public.chat_messages AS assistant_messages
    ON assistant_messages.conversation_id = conversations.id
   AND assistant_messages.role = 'assistant'
   AND assistant_messages.request_id = p_client_request_id
  WHERE conversations.id = p_conversation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_conversation_with_messages(
  uuid, text, text, text, jsonb, uuid, text
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.append_chat_message_pair(
  uuid, text, text, jsonb, uuid, text
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_conversation_with_messages(
  uuid, text, text, text, jsonb, uuid, text
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.append_chat_message_pair(
  uuid, text, text, jsonb, uuid, text
) TO authenticated;

-- Minimum table privileges needed for SECURITY INVOKER execution.
-- Assumption: authenticated already has USAGE on schema public.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversations TO authenticated;
GRANT SELECT, INSERT ON public.chat_messages TO authenticated;
GRANT SELECT ON public.documents TO authenticated;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
