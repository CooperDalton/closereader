create extension if not exists "pgcrypto";

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  storage_path text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create unique index if not exists chats_user_document_unique
  on public.chats (user_id, class_id, document_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.message_context (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page_number int,
  quote_text text not null,
  anchors_json jsonb,
  created_at timestamptz not null default now()
);

alter table public.classes enable row level security;
alter table public.documents enable row level security;
alter table public.chats enable row level security;
alter table public.messages enable row level security;
alter table public.message_context enable row level security;

drop policy if exists "classes_select_own" on public.classes;
create policy "classes_select_own"
  on public.classes
  for select
  using (user_id = auth.uid());

drop policy if exists "classes_insert_own" on public.classes;
create policy "classes_insert_own"
  on public.classes
  for insert
  with check (user_id = auth.uid());

drop policy if exists "classes_update_own" on public.classes;
create policy "classes_update_own"
  on public.classes
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "classes_delete_own" on public.classes;
create policy "classes_delete_own"
  on public.classes
  for delete
  using (user_id = auth.uid());

drop policy if exists "documents_select_own" on public.documents;
create policy "documents_select_own"
  on public.documents
  for select
  using (user_id = auth.uid());

drop policy if exists "documents_insert_own" on public.documents;
create policy "documents_insert_own"
  on public.documents
  for insert
  with check (user_id = auth.uid());

drop policy if exists "documents_update_own" on public.documents;
create policy "documents_update_own"
  on public.documents
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "documents_delete_own" on public.documents;
create policy "documents_delete_own"
  on public.documents
  for delete
  using (user_id = auth.uid());

drop policy if exists "chats_select_own" on public.chats;
create policy "chats_select_own"
  on public.chats
  for select
  using (user_id = auth.uid());

drop policy if exists "chats_insert_own" on public.chats;
create policy "chats_insert_own"
  on public.chats
  for insert
  with check (user_id = auth.uid());

drop policy if exists "chats_update_own" on public.chats;
create policy "chats_update_own"
  on public.chats
  for update
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "chats_delete_own" on public.chats;
create policy "chats_delete_own"
  on public.chats
  for delete
  using (user_id = auth.uid());

drop policy if exists "messages_select_own" on public.messages;
create policy "messages_select_own"
  on public.messages
  for select
  using (
    exists (
      select 1
      from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "messages_insert_own" on public.messages;
create policy "messages_insert_own"
  on public.messages
  for insert
  with check (
    exists (
      select 1
      from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "messages_update_own" on public.messages;
create policy "messages_update_own"
  on public.messages
  for update
  using (
    exists (
      select 1
      from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "messages_delete_own" on public.messages;
create policy "messages_delete_own"
  on public.messages
  for delete
  using (
    exists (
      select 1
      from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "message_context_select_own" on public.message_context;
create policy "message_context_select_own"
  on public.message_context
  for select
  using (
    exists (
      select 1
      from public.messages
      join public.chats on chats.id = messages.chat_id
      where messages.id = message_context.message_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "message_context_insert_own" on public.message_context;
create policy "message_context_insert_own"
  on public.message_context
  for insert
  with check (
    exists (
      select 1
      from public.messages
      join public.chats on chats.id = messages.chat_id
      where messages.id = message_context.message_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "message_context_update_own" on public.message_context;
create policy "message_context_update_own"
  on public.message_context
  for update
  using (
    exists (
      select 1
      from public.messages
      join public.chats on chats.id = messages.chat_id
      where messages.id = message_context.message_id
        and chats.user_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1
      from public.messages
      join public.chats on chats.id = messages.chat_id
      where messages.id = message_context.message_id
        and chats.user_id = auth.uid()
    )
  );

drop policy if exists "message_context_delete_own" on public.message_context;
create policy "message_context_delete_own"
  on public.message_context
  for delete
  using (
    exists (
      select 1
      from public.messages
      join public.chats on chats.id = messages.chat_id
      where messages.id = message_context.message_id
        and chats.user_id = auth.uid()
    )
  );

insert into storage.buckets (id, name, public)
values ('pdfs', 'pdfs', false)
on conflict (id) do nothing;

drop policy if exists "pdfs_select_own" on storage.objects;
create policy "pdfs_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'pdfs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pdfs_insert_own" on storage.objects;
create policy "pdfs_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'pdfs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pdfs_update_own" on storage.objects;
create policy "pdfs_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'pdfs'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'pdfs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "pdfs_delete_own" on storage.objects;
create policy "pdfs_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'pdfs'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
