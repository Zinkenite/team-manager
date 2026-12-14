alter table public.chat_messages
  add column if not exists reply_to_id uuid references public.chat_messages(id) on delete set null,
  add column if not exists reply_to_author text,
  add column if not exists reply_to_preview text;

create index if not exists idx_chat_messages_reply_to_id
  on public.chat_messages (reply_to_id)
  where reply_to_id is not null;
