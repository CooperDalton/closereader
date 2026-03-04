# CloseReader

CloseReader is a Next.js + Supabase web app for reading difficult literature PDFs with inline AI help.

## MVP Included

- Google-only auth via Supabase Auth
- Class CRUD
- PDF upload into class (Supabase Storage)
- 3-pane workspace (classes/docs, PDF viewer, chat)
- Text highlight popover with `Explain` and `Ask`
- Composer-level pending context attachments (no separate chips panel)
- Streaming assistant responses via Vercel AI SDK
- Persistence for chats, messages, and per-message context attachments

## Stack

- Next.js App Router + TypeScript + Tailwind CSS
- Supabase: Auth, Postgres, Storage, RLS
- `react-pdf` (PDF.js) for rendering/selectable text
- Vercel AI SDK (`ai`) + OpenAI provider (`@ai-sdk/openai`)

## Local Setup

1. Install dependencies:

```bash
npm install
```

2. Create `.env.local` from `.env.example` and fill values:

```bash
cp .env.example .env.local
```

Required env vars:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `NEXT_PUBLIC_SUPABASE_PDF_BUCKET` (default: `pdfs`)
- `OPENAI_API_KEY`
- `AI_MODEL` (default: `gpt-4o-mini`)

3. In Supabase SQL editor, run [`supabase/schema.sql`](./supabase/schema.sql).

4. In Supabase Auth settings:
- Enable Google provider.
- Add redirect URL: `http://localhost:3000/auth/callback`

5. Start dev server:

```bash
npm run dev
```

## Routes

- `/login` Google sign-in
- `/workspace` main app
- `POST /api/documents/upload` upload PDF + create `documents` row
- `POST /api/chat` stream AI response + persist `messages` and `message_context`

## Data Model

Defined in [`supabase/schema.sql`](./supabase/schema.sql):

- `classes`
- `documents`
- `chats`
- `messages`
- `message_context`

All protected with owner-based RLS (`auth.uid()`).
