-- Wovenly — RLS hardening (audit 2026-12-28).
-- OWNER ACTION: run this ONCE in the Supabase SQL editor of the
-- wovenly project. It only replaces policies / adds check
-- constraints; it does not delete data. Safe to re-run (policies
-- are dropped if they exist; constraints are added only if absent
-- via DO blocks). App writes were checked against every rule:
-- versions are inserted with created_by = the signed-in user,
-- messages only with role 'user'/'assistant', and all lengths are
-- already capped in the app below these limits.

-- 1) projects_update: an editor must not be able to change owner_id
--    (previously WITH CHECK only required can_edit_project on the
--    NEW row, so an editor could set owner_id to themselves and
--    become owner). Pin owner_id to the existing row's owner.
-- Security-definer helper (avoids RLS recursion in the policy).
create or replace function public.project_owner(p_project uuid)
returns uuid
language sql stable security definer set search_path = public
as $$ select owner_id from public.projects where id = p_project; $$;
grant execute on function public.project_owner(uuid) to authenticated;

drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects
  for update
  using (public.can_edit_project(id))
  with check (
    public.can_edit_project(id)
    and owner_id = public.project_owner(id)
  );

-- 2) versions_insert: created_by must be the caller.
drop policy if exists versions_insert on public.project_versions;
create policy versions_insert on public.project_versions
  for insert with check (
    public.can_edit_project(project_id)
    and created_by = auth.uid()
  );

-- 3) messages_insert: no forging 'system' messages.
drop policy if exists messages_insert on public.ai_messages;
create policy messages_insert on public.ai_messages
  for insert with check (
    role in ('user', 'assistant')
    and exists (
      select 1 from public.ai_conversations c
      where c.id = conversation_id and public.can_edit_project(c.project_id))
  );

-- 4) Length caps so direct PostgREST writes cannot bypass app caps
--    (storage abuse). Generous vs app limits: prompt 4000, file
--    content 60000, description 500, message content ~ a few KB.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'projects_prompt_len') then
    alter table public.projects
      add constraint projects_prompt_len
      check (prompt is null or char_length(prompt) <= 8000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'projects_description_len') then
    alter table public.projects
      add constraint projects_description_len
      check (description is null or char_length(description) <= 2000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'project_files_content_len') then
    alter table public.project_files
      add constraint project_files_content_len
      check (char_length(content) <= 120000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_messages_content_len') then
    alter table public.ai_messages
      add constraint ai_messages_content_len
      check (char_length(content) <= 20000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'project_versions_summary_len') then
    alter table public.project_versions
      add constraint project_versions_summary_len
      check (char_length(summary) <= 2000);
  end if;
end $$;
