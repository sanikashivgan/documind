# DocuMind

DocuMind is a document intelligence web application for uploading documents, reading extracted text, finding relevant passages, and asking questions grounded in a selected document. It uses Next.js for the web application and Supabase for authentication, document data, private file storage, and saved AI conversation history.

The application and its automated unit tests are implemented in this repository. A Supabase project and its schema must be configured before using authenticated features. AI answers require a Gemini API key. Live provider integration and a production deployment are not verified by this repository.

## Features and status

| Feature | Status |
|---|---|
| Email/password sign-up and sign-in, email confirmation callback, sign-out, and password recovery | Implemented; requires Supabase Auth configuration |
| Authenticated document dashboard, list search, pagination, and deletion | Implemented; requires the Supabase document schema and policies |
| PDF, DOCX, and TXT upload, text extraction, and per-user duplicate detection | Implemented; files are limited to 10 MiB |
| Document reader with extracted text, headings, and available PDF page markers | Implemented |
| Passage search within the selected document | Implemented; deterministic local text retrieval, no AI provider required |
| AI answers grounded in retrieved passages, with verbatim-claim checking and source excerpts | Implemented; requires `GEMINI_API_KEY` and network access to Gemini |
| Chat History for saved AI conversations | Implemented; requires the Chat History Supabase migrations |
| OCR for scanned or image-only files | Not implemented |
| Initial `public.documents` schema bootstrap migration | Not included; provision the base table before applying the migrations |
| Hosted production deployment | No deployment configuration or verified deployment is included |

Chat History records questions submitted with **Ask AI** and their generated answers. Passage searches are not saved as conversations.

## Technology and architecture

- **Next.js 16 / React 19 / TypeScript** — App Router pages, API route handlers, and UI.
- **Tailwind CSS 4** — Styling.
- **Supabase Auth and `@supabase/ssr`** — Email/password authentication and cookie-backed server sessions.
- **Supabase Postgres and Storage** — Document metadata, extracted text, private uploaded files, and conversation/message records.
- **Gemini API** — Optional server-side answer generation.
- **`pdf-parse` and Mammoth** — PDF and DOCX text extraction.
- **Node.js built-in test runner** — Unit tests and offline retrieval evaluation.

The browser calls authenticated Next.js route handlers. Handlers use the current Supabase user and scope document and conversation operations to that user. Supabase Row Level Security and Storage policies add a database-side ownership boundary. For AI questions, the server retrieves passages from the selected document, asks Gemini for claims quoted from those passages, and checks each claim against its source before returning it.

## Repository structure

```text
documind/
├── app/
│   ├── api/
│   │   ├── conversations/             # List, read, and delete saved conversations
│   │   └── documents/                 # Upload/list, delete, passage search, and AI messages
│   ├── auth/
│   │   ├── callback/                  # Supabase sign-up/auth callback
│   │   └── confirm/                   # Password-recovery confirmation
│   ├── dashboard/                     # Authenticated document library and Chat History
│   ├── documents/[id]/                # Document reader, passage search, and Q&A
│   └── login/, signup/, forgot-password/, reset-password/
├── components/
│   ├── auth/                          # Authentication forms and layout
│   ├── dashboard/                     # Dashboard, document list, and Chat History UI
│   ├── documents/                     # Reader and question/search UI
│   └── landing/                       # Public landing page sections
├── lib/
│   ├── auth/                          # Auth callback and sign-out helpers/tests
│   ├── conversations/                 # Chat History handlers and tests
│   ├── documents/                     # Upload, extraction, retrieval, answer, and tests
│   │   └── evaluation/                # Synthetic fixtures and offline evaluation
│   └── supabase/                      # Browser and server Supabase clients
├── public/                            # Static assets
├── scripts/                           # Large-document performance harness
├── supabase/migrations/               # Incremental SQL migrations
└── package.json
```

Generated large-document fixtures and reports are written under the ignored `test-fixtures/.generated/` directory.

## Prerequisites

- Node.js **22.6 or later** (the test command uses Node's `--experimental-strip-types` option).
- npm.
- A Supabase project for Auth, Postgres, and Storage.
- A Gemini API key only if using AI answers.

## Local setup

From PowerShell:

```powershell
git clone https://github.com/sanikashivgan/documind.git
Set-Location documind
npm ci
```

Create a root-level `.env.local` file with the environment variables listed below. Keep it local; `.env*` files are ignored by Git.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL used by the browser and server clients |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key used by the browser and server clients |
| `GEMINI_API_KEY` | For AI answers | Server-side Gemini API key; never expose it through a `NEXT_PUBLIC_` variable |

Do not add service-role keys, passwords, access tokens, or other privileged credentials to the repository or client-side code.

## Supabase setup and migrations

Use a development Supabase project when setting up or testing this application. These instructions do not require or authorize changes to production data.

1. Create a Supabase project, enable email/password authentication, and configure its Auth redirect allowlist for the local callback paths `http://localhost:3000/auth/callback` and `http://localhost:3000/auth/confirm`. Configure email templates and recovery redirects to match the callback flow used by the app.
2. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.
3. Provision the base `public.documents` table. **No checked-in migration creates this initial table.** The application uses `id`, `user_id`, `name`, `storage_path`, `file_type`, `file_size`, `extracted_text`, `processing_status`, and `created_at`; the migrations and conversation foreign keys expect UUID identifiers, including a UUID `user_id`.
4. Create a private Storage bucket named `documents` before applying the first migration. The first ownership-policy migration assumes both the base table and bucket already exist.
5. Apply the migrations in timestamp order using the Supabase CLI or your project's migration process:

   | Migration | Purpose |
   |---|---|
   | `20261102201500_document_ownership_policies.sql` | Enables document RLS and per-user document and Storage ownership policies; assumes the table and bucket exist |
   | `20261106195500_enforce_private_documents_bucket.sql` | Creates or enforces the non-public `documents` bucket |
   | `20261106213400_add_document_content_hash.sql` | Adds the SHA-256 content hash and per-user duplicate constraint/index |
   | `20261208045327_add_chat_history_tables.sql` | Creates conversation/message tables, indexes, and ownership policies |
   | `20261208060616_chat_history_rpc_idempotency.sql` | Adds request IDs/hashes and transactional RPCs for storing message pairs |
   | `20261208081500_fix_chat_rpc_variable_conflict.sql` | Corrects PL/pgSQL variable ambiguity in the Chat History RPCs |

These are incremental migrations, not a complete database bootstrap. Review the schema and policies for the target project, provision the missing prerequisites, and apply migrations in order. The repository does not include credentials for or evidence of migrations applied to a hosted project.

## Authentication

The app implements email/password sign-up and sign-in, sign-out, email confirmation through `/auth/callback`, and password recovery through `/auth/confirm` followed by `/reset-password`. Supabase Auth settings and email templates must allow the appropriate local redirect URLs. Authenticated pages and API handlers obtain the current user from Supabase; document and conversation data is scoped to that user.

## Document upload and extraction

Upload PDF, DOCX, or TXT files from the dashboard. The server validates file type and content, accepts files up to **10 MiB**, extracts text, computes a content hash, and checks for duplicate content belonging to the current user. Files and extracted text are saved to the private `documents` Storage bucket and `public.documents` table.

- PDF: extracted with `pdf-parse`; page markers are retained when page-level text is available.
- DOCX: raw text is extracted with Mammoth.
- TXT: decoded as UTF-8.

Empty, invalid, unsupported, or unreadable files are rejected. OCR is not provided, so scanned or image-only PDFs may have no searchable text.

## Passage search and AI Q&A

On a document page, **Search passages** searches the selected document's extracted text without calling Gemini. Retrieval is deterministic and uses local token/phrase ranking with term rarity and section/context heuristics. It does not use embeddings or a vector database and does not search across a user's other documents.

**Ask AI** requires `GEMINI_API_KEY` and server network access to Gemini. The handler retrieves a bounded set of passages from the selected document, sends the question and passages to the `gemini-3.5-flash-lite` model, and checks returned verbatim claims against those passages. The response includes supporting excerpts and available section/page metadata, or declines to answer when supported evidence is unavailable. Live Gemini calls are not part of the offline unit tests.

## Chat History

Successful **Ask AI** exchanges are persisted as user/assistant message pairs under a conversation associated with the document. The dashboard can list conversations, search by message content or document name, load more results, reopen a conversation, and delete it. Opening a conversation displays its saved messages on the document page. This feature requires the three Chat History migrations above and a configured Gemini API key for new questions. Passage-search requests are not persisted.

## Development and validation commands

Run the local server:

```powershell
npm run dev
```

Open `http://localhost:3000` after configuring Supabase. Set `GEMINI_API_KEY` and restart the server to enable AI answers; passage search works without it.

Available checks:

```powershell
npm run lint
npx tsc --noEmit
node --experimental-strip-types --test
npm run build
```

The test command uses Node's built-in test runner to discover and run the `.test.mjs` files. There are no separate `test` or `typecheck` scripts in `package.json`.

The deterministic offline retrieval evaluation can also be run with:

```powershell
node --experimental-strip-types lib/documents/evaluation/run-evaluation.mjs
```

The current offline evaluation uses synthetic fixtures and reports:

| Fixture set | Cases | Expected evidence in top 1 | In top 3 | In top 6 | Expected answer facts supported |
|---|---:|---:|---:|---:|---:|
| Original | 40/40 | 34/40 | 40/40 | 40/40 | 43/43 |
| Expanded | 49/49 | 43/51 | 51/51 | 51/51 | 54/54 |

These metrics measure annotated retrieval evidence and answer-fact support only. They do not test hosted Supabase, live Gemini responses, or end-to-end production behavior. The large-document harness is available as `npm run perf:large-documents`; a generated report is a local harness result, not a published performance guarantee.

## Deployment

No hosting-provider configuration or verified deployment is included. To deploy on a Next.js-compatible Node.js host:

1. Provision the required Supabase schema, private bucket, policies, and migrations in the intended environment.
2. Configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in the host's environment settings; configure `GEMINI_API_KEY` only when enabling AI answers.
3. Build and run the production server:

   ```powershell
   npm ci
   npm run build
   npm start
   ```

4. Configure the Supabase Auth site URL, redirect allowlist, and email templates for the deployed application origin. Do not treat successful local builds as verification of a hosted deployment.

## Known limitations

- OCR for scanned/image-only files is not implemented.
- The initial `public.documents` table schema must be provisioned separately.
- Retrieval is local and text-based, limited to the selected document; there is no vector/embedding index or cross-document retrieval.
- Uploads are limited to 10 MiB. Extraction quality depends on readable text in the PDF/DOCX/TXT input.
- Gemini answers depend on external provider availability, network access, and a valid key. Live provider behavior is not covered by automated unit tests.
- Chat History persists AI Q&A only, not passage searches, and depends on applying its Supabase migrations.
- Offline evaluation uses synthetic fixtures and does not establish hosted end-to-end correctness or production readiness.
- No production deployment, deployment URL, screenshots, contribution guide, or license is included in this repository.
