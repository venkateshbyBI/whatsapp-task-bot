-- 007_groups_and_recovery.sql
-- 1) authorized_groups: which WhatsApp groups may create/close tasks (Workflow 1 only).
--    Edit it in Supabase (Table Editor) - no code change or redeploy needed.
-- 2) whatsapp_messages.created_at + claim_stuck_messages(): recover inbound messages that were saved
--    but never processed (for example the app restarted right after the webhook was accepted).
-- Re-runnable. Run after 002-005. Run 005_security.sql again afterwards (or run the grants below).

-- ---------------------------------------------------------------- authorized groups
create table if not exists public.authorized_groups (
    id                 uuid primary key default gen_random_uuid(),
    whatsapp_group_id  text not null unique check (length(btrim(whatsapp_group_id)) > 0),
    group_name         text not null check (length(btrim(group_name)) between 1 and 120),
    tasks_enabled      boolean not null default true,   -- false = the bot ignores this group completely
    notes              text,
    created_at         timestamptz not null default now(),
    updated_at         timestamptz not null default now()
);

drop trigger if exists authorized_groups_updated_at on public.authorized_groups;
create trigger authorized_groups_updated_at before update on public.authorized_groups
    for each row execute function public.set_updated_at();

alter table public.authorized_groups enable row level security;

create or replace function public.get_group_config(p_group_id text)
returns jsonb
language sql
stable
set search_path = public
as $$
    select jsonb_build_object('id', g.id, 'whatsapp_group_id', g.whatsapp_group_id,
                              'group_name', g.group_name, 'tasks_enabled', g.tasks_enabled)
    from public.authorized_groups g
    where g.whatsapp_group_id = p_group_id;
$$;

-- ---------------------------------------------------------------- stuck message recovery
do $$
begin
    if not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'whatsapp_messages'
                      and column_name = 'created_at') then
        alter table public.whatsapp_messages add column created_at timestamptz not null default now();
        -- one-time: rows that existed before this migration are never replayed
        update public.whatsapp_messages set created_at = received_at;
    end if;
end $$;

create index if not exists whatsapp_messages_unprocessed_idx
    on public.whatsapp_messages (created_at)
    where direction = 'inbound' and processed_status = 'received';

-- Returns inbound messages that are still 'received' after p_min_age_seconds (max 24h old) and
-- bumps their created_at so overlapping runs never take the same message twice.
create or replace function public.claim_stuck_messages(
    p_min_age_seconds integer default 300, p_limit integer default 20)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_rows jsonb;
begin
    with c as (
        select id from public.whatsapp_messages
        where direction = 'inbound' and processed_status = 'received'
          and created_at < now() - make_interval(secs => p_min_age_seconds)
          and created_at > now() - interval '24 hours'
        order by created_at
        limit p_limit
        for update skip locked
    ), u as (
        update public.whatsapp_messages m set created_at = now()
          from c where m.id = c.id
        returning m.id, m.raw_payload, m.to_number
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'raw', raw_payload, 'to_number', to_number)),
                    '[]'::jsonb)
      into v_rows from u;
    return v_rows;
end;
$$;

-- ---------------------------------------------------------------- permissions (same rules as 005)
revoke all on public.authorized_groups from anon, authenticated;
revoke execute on function public.get_group_config(text), public.claim_stuck_messages(integer, integer)
    from public, anon, authenticated;
grant all on public.authorized_groups to service_role;
grant execute on function public.get_group_config(text), public.claim_stuck_messages(integer, integer)
    to service_role;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------- how to manage groups
-- Add / enable:  insert into public.authorized_groups (whatsapp_group_id, group_name)
--                values ('<group id from the webhook>', 'Foresight Ops') on conflict (whatsapp_group_id)
--                do update set group_name = excluded.group_name, tasks_enabled = true;
-- Disable:       update public.authorized_groups set tasks_enabled = false where group_name = 'Foresight Ops';
-- List:          select group_name, whatsapp_group_id, tasks_enabled from public.authorized_groups;
