-- Wovenly — BYOK (bring your own key) AI provider keys.
-- Run ONCE in the Supabase SQL editor, after 0001_init.sql.
--
-- SECURITY: encrypted_key holds AES-256-GCM CIPHERTEXT only
-- (v1:iv:tag:ciphertext, see lib/ai/crypto.ts). The decryption key is
-- the server-only BYOK_ENCRYPTION_KEY environment variable. Plaintext
-- user keys must never be stored, logged, or sent to the client; the
-- client only ever sees key_last4 for display.

create table public.user_ai_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Extensible: add 'openai' / 'anthropic' / 'openrouter' here later.
  provider text not null check (provider in ('gemini')),
  encrypted_key text not null,
  key_last4 text,
  model text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, provider)
);

create index user_ai_keys_user_idx on public.user_ai_keys (user_id);

alter table public.user_ai_keys enable row level security;

-- Owner-only: a user can see and manage only their own key rows.
create policy user_ai_keys_own on public.user_ai_keys
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Data API grants (RLS still restricts rows), same pattern as 0001.
grant select, insert, update, delete on public.user_ai_keys to authenticated;
