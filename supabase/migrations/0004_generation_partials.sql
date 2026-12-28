-- Wovenly — generation mediator store (2026-12-28).
-- OWNER ACTION: run this ONCE in the Supabase SQL editor of the
-- wovenly project. Safe to re-run (create if not exists; policies
-- dropped if they exist). Until it is run, the app falls back to
-- client-side sequence state + project_files, so nothing breaks.
--
-- Why: file-by-file streaming generation used to keep completed
-- files and truncated partials only in browser state, so a
-- refresh (or a failed file) lost them. Supabase now acts as the
-- mediator: each validated file is upserted into project_files
-- immediately and recorded here as 'completed'; a truncated
-- partial is stored here as 'partial' (never in project_files,
-- so the live site is never broken by half-written code). The
-- client pulls this state on mount and offers Resume. Rows are
-- deleted when generation completes.

create table if not exists public.generation_partials (
  project_id uuid not null references public.projects (id) on delete cascade,
  path text not null check (
    path in ('index.html', 'src/main.tsx', 'src/App.tsx', 'src/styles.css')
  ),
  content text not null default '' check (char_length(content) <= 60000),
  state text not null default 'partial'
    check (state in ('partial', 'completed')),
  problem text check (problem is null or char_length(problem) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (project_id, path)
);

alter table public.generation_partials enable row level security;

drop policy if exists generation_partials_read on public.generation_partials;
create policy generation_partials_read on public.generation_partials
  for select using (public.can_read_project(project_id));

drop policy if exists generation_partials_write on public.generation_partials;
create policy generation_partials_write on public.generation_partials
  for all using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

-- Data API grants (RLS still restricts rows); without these,
-- signed-in users hit "permission denied" despite policies.
grant select, insert, update, delete
  on public.generation_partials to authenticated;
