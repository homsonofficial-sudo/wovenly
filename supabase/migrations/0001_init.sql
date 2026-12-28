-- Wovenly — initial schema. Run ONCE in the Supabase SQL editor of a NEW
-- Supabase project (separate from NEXORA). Safe to inspect before running;
-- not idempotent — do not re-run after success.

create extension if not exists pgcrypto;

-- ---------- tables ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text,
  prompt text,
  plan jsonb,
  status text not null default 'draft'
    check (status in ('draft', 'generating', 'ready', 'error')),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  path text not null check (
    path not like '%..%' and path not like '/%'
    and (path like 'src/%' or path like 'public/%'
         or path in ('package.json', 'index.html', 'README.md', '.env.example'))
  ),
  content text not null default '',
  language text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, path)
);

create table public.project_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  version_number int not null,
  summary text not null,
  snapshot jsonb not null,          -- [{path, content}, ...] full copy
  modified_paths text[] not null default '{}',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, version_number)
);

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  operations jsonb,                  -- file operations applied, if any
  created_at timestamptz not null default now()
);

create table public.project_assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null,
  storage_path text not null,
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes <= 5242880),
  created_at timestamptz not null default now()
);

create table public.usage_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  project_id uuid references public.projects (id) on delete set null,
  kind text not null check (kind in ('plan', 'generate', 'edit', 'repair')),
  model text,
  input_tokens int,
  output_tokens int,
  success boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.shared_projects (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create index projects_owner_idx on public.projects (owner_id, updated_at desc);
create index project_files_project_idx on public.project_files (project_id);
create index project_versions_project_idx on public.project_versions (project_id, version_number desc);
create index ai_messages_conversation_idx on public.ai_messages (conversation_id, created_at);
create index usage_records_user_idx on public.usage_records (user_id, created_at desc);

-- ---------- access helpers (security definer avoids RLS recursion) ----------
create or replace function public.project_role(p_project uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when exists (select 1 from public.projects
                 where id = p_project and owner_id = auth.uid()) then 'owner'
    else (select role from public.shared_projects
          where project_id = p_project and user_id = auth.uid())
  end;
$$;

create or replace function public.can_read_project(p_project uuid)
returns boolean language sql stable as
$$ select public.project_role(p_project) is not null; $$;

create or replace function public.can_edit_project(p_project uuid)
returns boolean language sql stable as
$$ select public.project_role(p_project) in ('owner', 'editor'); $$;

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.project_files enable row level security;
alter table public.project_versions enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.project_assets enable row level security;
alter table public.usage_records enable row level security;
alter table public.shared_projects enable row level security;

create policy profiles_own on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

create policy projects_read on public.projects
  for select using (public.can_read_project(id));
create policy projects_insert on public.projects
  for insert with check (owner_id = auth.uid());
create policy projects_update on public.projects
  for update using (public.can_edit_project(id))
  with check (public.can_edit_project(id));
create policy projects_delete on public.projects
  for delete using (owner_id = auth.uid());

create policy files_read on public.project_files
  for select using (public.can_read_project(project_id));
create policy files_write on public.project_files
  for all using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

create policy versions_read on public.project_versions
  for select using (public.can_read_project(project_id));
create policy versions_insert on public.project_versions
  for insert with check (public.can_edit_project(project_id));

create policy conversations_read on public.ai_conversations
  for select using (public.can_read_project(project_id));
create policy conversations_write on public.ai_conversations
  for all using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

create policy messages_read on public.ai_messages
  for select using (exists (
    select 1 from public.ai_conversations c
    where c.id = conversation_id and public.can_read_project(c.project_id)));
create policy messages_insert on public.ai_messages
  for insert with check (exists (
    select 1 from public.ai_conversations c
    where c.id = conversation_id and public.can_edit_project(c.project_id)));

create policy assets_read on public.project_assets
  for select using (public.can_read_project(project_id));
create policy assets_write on public.project_assets
  for all using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

create policy usage_own_read on public.usage_records
  for select using (user_id = auth.uid());
create policy usage_own_insert on public.usage_records
  for insert with check (user_id = auth.uid());

create policy shared_read on public.shared_projects
  for select using (
    user_id = auth.uid()
    or exists (select 1 from public.projects p
               where p.id = project_id and p.owner_id = auth.uid()));
create policy shared_manage on public.shared_projects
  for all using (exists (
    select 1 from public.projects p
    where p.id = project_id and p.owner_id = auth.uid()))
  with check (exists (
    select 1 from public.projects p
    where p.id = project_id and p.owner_id = auth.uid()));

-- ---------- profile auto-create on signup ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name',
                           split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Data API grants (RLS still restricts rows) ----------
-- Tables created via SQL do not automatically get API privileges; without
-- these grants signed-in users hit "permission denied" despite RLS policies.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.profiles, public.projects, public.project_files,
  public.project_versions, public.ai_conversations, public.ai_messages,
  public.project_assets, public.usage_records, public.shared_projects
  to authenticated;
grant execute on function public.project_role(uuid) to authenticated;
grant execute on function public.can_read_project(uuid) to authenticated;
grant execute on function public.can_edit_project(uuid) to authenticated;
