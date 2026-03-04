# Project Overview — PDF Highlight → “Ask / Explain” (Next.js + Supabase + Vercel AI SDK)

## Goal
A web app for reading difficult literature PDFs. Users upload PDFs into a “Class” and read them in a document workspace. When users highlight text in the PDF, a small popover appears with:
- **Explain**: immediately sends the selected text + an “explain” prompt to the AI and streams the response into the chat.
- **Ask**: inserts the selected text into the chat composer as attached context (like “Ask ChatGPT” on highlight), letting the user type their own question and send.

Key clarification: **No separate “chips” or context panel UI.** The highlight text is just appended/attached into the chat composer area on the right, so it behaves like “selected text context for your next message.”

---

## Core UX

### Layout (3-pane)
- **Left sidebar**: Classes + documents navigation.
- **Center**: PDF viewer.
- **Right sidebar**: Chat (ChatGPT-style), with a composer at the bottom.

### Highlight interaction (popover)
When user selects text in the PDF:
Popover buttons:
1) **Explain**
   - Creates a “context attachment” from the selection
   - Auto-sends a message: “Explain the selected passage in plain English…”
   - Streams AI response into chat
   - Persists the context attachment + messages

2) **Ask**
   - Adds the selected passage into the chat composer as a **pending context attachment**
   - User types their question and hits Send
   - The pending context attachment is included only for that next message (unless user keeps it)

### Chat composer behavior (pending context)
- Composer shows an “Attached context” block above the text input containing:
  - the selected quote (collapsed/expandable)
  - page number (if available)
  - remove (X)
- User can attach multiple selections (stacked blocks) before sending.
- On Send:
  - pending attachments are bound to the outgoing user message
  - composer resets (attachments cleared by default)

---

## MVP Feature Set
1) Auth: **Google login only** (Supabase Auth)
2) Class CRUD
3) Upload PDF into a class (Supabase Storage)
4) PDF viewer
5) Text selection popover: **Explain** + **Ask**
6) Chat sidebar with streaming responses (Vercel AI SDK)
7) Persistence: classes, documents, chats, messages, and per-message attached context

---

## Tech Stack
- Next.js (App Router), TypeScript, Tailwind
- Supabase: Auth (Google), Postgres, Storage, RLS
- PDF rendering: PDF.js wrapper (e.g., react-pdf)
- AI: **Vercel AI SDK** (streaming) + your model provider of choice

---

## Data Model (Supabase / Postgres)

### `classes`
- `id` uuid pk
- `user_id` uuid
- `name` text
- `created_at` timestamptz

### `documents`
- `id` uuid pk
- `class_id` uuid fk
- `user_id` uuid
- `title` text
- `storage_path` text
- `created_at` timestamptz

### `chats`
- `id` uuid pk
- `class_id` uuid fk
- `document_id` uuid fk (nullable if you later want class-level chat)
- `user_id` uuid
- `created_at` timestamptz

### `messages`
- `id` uuid pk
- `chat_id` uuid fk
- `role` text ('user'|'assistant')
- `content` text
- `created_at` timestamptz

### `message_context`
Stores “attached selected text” for a specific user message.
- `id` uuid pk
- `message_id` uuid fk -> messages
- `document_id` uuid fk -> documents
- `page_number` int nullable
- `quote_text` text
- `anchors_json` jsonb nullable *(selection anchor info if available)*
- `created_at` timestamptz

Notes:
- Context is stored **per message**, not as a separate persistent “chip” UI.
- A single user message can have multiple `message_context` rows.

---

## RLS (Permissions)
- All tables readable/writable only by `auth.uid()` owner:
  - `classes.user_id = auth.uid()`
  - `documents.user_id = auth.uid()`
  - `chats.user_id = auth.uid()`
  - `messages` join through chat ownership
  - `message_context` join through message/chat ownership

---

## API Routes (Next.js)

### `POST /api/documents/upload`
- Upload PDF to Supabase Storage
- Create `documents` row
- (Optional later) extraction pipeline

### `POST /api/chat`
Vercel AI SDK streaming endpoint.
Input:
- `chat_id`
- `user_text`
- `context_attachments[]`: [{ quote_text, page_number, document_id, anchors_json }]
- `mode`: 'ask' | 'explain'

Behavior:
- Build model messages:
  - system instruction
  - user message that includes attached context + the user’s question
- Stream assistant response
- Persist:
  - user `messages` row
  - associated `message_context` rows
  - assistant `messages` row

---

## Prompting Strategy (Simple + Grounded)
System:
- Explain in plain English, define uncommon words, stay faithful to quoted text.
- If user asks for interpretation, provide interpretation but label it clearly.
- Prefer citing page numbers when provided.

User payload structure:
- “Attached context:”
  - Quote 1 (p. X): “...”
  - Quote 2 (p. Y): “...”
- “User question: ...”

Explain mode:
- Same structure, but “User question” is auto-generated:
  - “Explain the attached passage clearly; summarize meaning + key references.”

---

## UI Components (MVP)
- `LeftNav` (classes/docs)
- `DocumentWorkspace`
  - `PdfViewer` (render + selection capture)
  - `SelectionPopover` (Explain / Ask)
  - `ChatSidebar`
    - `MessageList`
    - `Composer`
      - `PendingContextAttachments` (inline blocks above input)

---

## Selection Capture Notes
Minimum viable:
- Store `quote_text`
- Store `page_number` if PDF viewer can provide it reliably
Optional:
- `anchors_json` for future “jump to highlight” behavior

---

## Build Order (Fast Path)
1) Supabase project + Google OAuth + RLS
2) DB tables
3) Next.js layout + auth gate
4) Class CRUD
5) PDF upload + document list
6) PDF viewer
7) Selection popover + “Ask” inserts selection into composer
8) Chat sidebar + Vercel AI SDK `/api/chat` streaming
9) “Explain” shortcut flow (attach selection + auto-send)
10) Persistence of messages + message_context

---

## Success Criteria
- Highlight → **Ask** attaches quote into composer, user asks question, response streams.
- Highlight → **Explain** immediately streams an explanation.
- All content persists per user and is organized by Class → Document.