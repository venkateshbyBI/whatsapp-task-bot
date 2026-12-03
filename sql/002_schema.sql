-- 002_schema.sql
-- Tables, sequences, indexes and updated_at triggers. All timestamps are timestamptz (stored in UTC).
-- Re-runnable: safe to execute again on an existing database.

-- ---------------------------------------------------------------- settings
create table if not exists public.app_settings (
    key         text primary key,
    value       text not null,
    updated_at  timestamptz not null default now()
);
-- 'test' enables the simulate-age admin function; 'production' blocks it. Set by the seed scripts.
insert into public.app_settings (key, value) values ('environment', 'unset')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- helpers
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

-- ---------------------------------------------------------------- employees
create table if not exists public.employees (
    id               uuid primary key default gen_random_uuid(),
    name             text not null check (length(btrim(name)) between 1 and 80),
    -- E.164 digits without '+', exactly as WhatsApp sends them (e.g. 919876543210)
    whatsapp_number  text not null unique check (whatsapp_number ~ '^[1-9][0-9]{7,14}$'),
    role             text not null default 'employee'
                     check (role in ('employee', 'team_leader', 'admin')),
    team_leader_id   uuid references public.employees (id) on delete set null,
    is_active        boolean not null default true,
    last_inbound_at  timestamptz,               -- last message FROM this person (24h window)
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now()
);
-- Names are used for @mentions, so active names must be unique (case-insensitive).
create unique index if not exists employees_active_name_uq
    on public.employees (lower(btrim(name))) where is_active;

drop trigger if exists employees_updated_at on public.employees;
create trigger employees_updated_at before update on public.employees
    for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- tasks
create sequence if not exists public.task_short_ref_seq start 1;

create or replace function public.format_short_ref(p_n bigint)
returns text
language sql
immutable
as $$
    select 'T-' || case when p_n < 10000 then lpad(p_n::text, 4, '0') else p_n::text end;
$$;

create or replace function public.next_short_ref()
returns text
language sql
volatile
set search_path = public
as $$
    select public.format_short_ref(nextval('public.task_short_ref_seq'));
$$;

create table if not exists public.tasks (
    id                     uuid primary key default gen_random_uuid(),
    short_ref              text not null unique default public.next_short_ref(),
    task_text              text not null check (length(btrim(task_text)) between 1 and 1000),
    assigned_to            uuid not null references public.employees (id),
    assigned_by            uuid not null references public.employees (id),
    status                 text not null default 'pending'
                           check (status in ('pending', 'completed', 'cancelled')),
    reminder_count         integer not null default 0 check (reminder_count between 0 and 3),
    escalation_sent_at     timestamptz,
    completed_at           timestamptz,
    completed_by           uuid references public.employees (id),
    completion_message_id  text,
    source_message_id      text,                -- WhatsApp message id that created the task
    channel                text not null default 'direct'
                           check (channel in ('direct', 'group', 'admin')),
    group_id               text,
    created_at             timestamptz not null default now(),
    updated_at             timestamptz not null default now(),
    -- one message can assign several people, but never the same person twice
    constraint tasks_source_assignee_uq unique (source_message_id, assigned_to)
);

create index if not exists tasks_pending_created_idx
    on public.tasks (created_at) where status = 'pending';
create index if not exists tasks_assignee_status_idx
    on public.tasks (assigned_to, status);

drop trigger if exists tasks_updated_at on public.tasks;
create trigger tasks_updated_at before update on public.tasks
    for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- task_notifications
create table if not exists public.task_notifications (
    id               uuid primary key default gen_random_uuid(),
    task_id          uuid not null references public.tasks (id) on delete cascade,
    kind             text not null check (kind in
                     ('assignment', 'reminder_1', 'reminder_2', 'reminder_3', 'escalation', 'completion_ack')),
    recipient_id     uuid references public.employees (id),
    recipient_number text not null,
    status           text not null default 'queued' check (status in
                     ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled', 'skipped')),
    channel          text check (channel in ('template', 'text', 'interactive')),
    attempt_count    integer not null default 0,
    last_error       text,
    next_attempt_at  timestamptz not null default now(),
    lease_until      timestamptz,               -- crash recovery for 'sending' rows
    wa_message_id    text unique,
    sent_at          timestamptz,
    delivered_at     timestamptz,
    read_at          timestamptz,
    failed_at        timestamptz,
    created_at       timestamptz not null default now(),
    updated_at       timestamptz not null default now(),
    constraint task_notifications_task_kind_uq unique (task_id, kind)   -- each stage at most once
);

create index if not exists task_notifications_due_idx
    on public.task_notifications (next_attempt_at) where status in ('queued', 'sending');

drop trigger if exists task_notifications_updated_at on public.task_notifications;
create trigger task_notifications_updated_at before update on public.task_notifications
    for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- whatsapp_messages
create table if not exists public.whatsapp_messages (
    id                uuid primary key default gen_random_uuid(),
    wa_message_id     text unique,              -- dedupes Meta webhook retries
    direction         text not null check (direction in ('inbound', 'outbound')),
    from_number       text,
    to_number         text,
    type              text,
    body              text,
    raw_payload       jsonb,
    sender_id         uuid references public.employees (id) on delete set null,
    related_task_id   uuid references public.tasks (id) on delete set null,
    received_at       timestamptz not null default now(),
    processed_status  text not null default 'received'
                      check (processed_status in ('received', 'processed', 'ignored', 'failed', 'sent')),
    error             text
);

create index if not exists whatsapp_messages_received_idx
    on public.whatsapp_messages (received_at desc);

-- ---------------------------------------------------------------- task_activity_logs
create table if not exists public.task_activity_logs (
    id          uuid primary key default gen_random_uuid(),
    task_id     uuid references public.tasks (id) on delete cascade,
    action      text not null,
    actor_id    uuid references public.employees (id) on delete set null,
    metadata    jsonb not null default '{}'::jsonb,
    created_at  timestamptz not null default now()
);

create index if not exists task_activity_logs_task_idx
    on public.task_activity_logs (task_id, created_at);
