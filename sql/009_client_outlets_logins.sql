-- 009_client_outlets_logins.sql
-- Adds:
--   * client outlets: one row per brand outlet, matching the client Excel sheet
--     (client name, brand, Swiggy ID, Zomato ID, area, city, assigned user, created by / at)
--   * login accounts for Admins: "must change password" after a temporary password, and the
--     date of the last password reset (from the activity log). No password is ever stored here.
--   * WhatsApp: when Meta reports error 131047 (24-hour window closed) for a free-form message,
--     the same notification is re-sent ONCE as the approved template (only if TEMPLATE_MODE is
--     not "never").
--
-- ADDITIVE ONLY: no table, column or row is dropped or deleted. Replaced functions only gain
-- extra output keys. Safe to run more than once. Run AFTER 008.

-- ================================================================ employees: password flag
alter table public.employees add column if not exists must_change_password boolean not null default false;

create or replace function public.web_login_flags(p_actor uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce((select jsonb_build_object('must_change_password', e.must_change_password,
                                               'has_login', e.auth_user_id is not null)
                     from public.employees e where e.id = p_actor), '{}'::jsonb);
$$;

-- Admin sets the flag (after a temporary password); the employee clears it after changing it.
create or replace function public.web_set_must_change(p_actor uuid, p_employee uuid, p_value boolean)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
    if p_value and not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if not p_value and p_actor <> p_employee then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    update public.employees set must_change_password = p_value where id = p_employee;
    if not found then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;
    perform public.log_activity(null, case when p_value then 'temporary_password_set' else 'password_changed' end,
                                p_actor, jsonb_build_object('employee_id', p_employee));
    return jsonb_build_object('ok', true);
end;
$$;

-- Same as 008, plus the "must change password" flag (Admins only).
create or replace function public.web_list_employees(p_actor uuid, p_include_inactive boolean default false)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.employee_json(e.id) || jsonb_build_object(
               'reports_to', (select jsonb_build_object('id', m.id, 'name', m.name)
                                from public.employees m where m.id = e.team_leader_id),
               'has_login', e.auth_user_id is not null,
               'can_assign', public.can_assign(p_actor, e.id),
               'must_change_password', case when a.role = 'admin' then e.must_change_password end)
             order by e.name), '[]'::jsonb)
    from public.employees e, public.employees a
    where a.id = p_actor and a.is_active
      and (e.is_active or p_include_inactive)
      and (a.role = 'admin' or e.id = a.id or public.is_subordinate(a.id, e.id));
$$;

-- ================================================================ client outlets (Excel: one row per brand outlet)
create table if not exists public.client_outlets (
    id           uuid primary key default gen_random_uuid(),
    client_id    uuid not null references public.clients (id) on delete cascade,
    brand_name   text not null check (length(btrim(brand_name)) between 1 and 150),
    swiggy_id    text check (swiggy_id is null or swiggy_id ~ '^[0-9]{3,12}$'),
    zomato_id    text check (zomato_id is null or zomato_id ~ '^[0-9]{3,12}$'),
    area         text check (area is null or length(area) <= 120),
    city         text check (city is null or length(city) <= 80),
    assigned_to  uuid references public.employees (id) on delete set null,
    notes        text check (notes is null or length(notes) <= 1000),
    is_active    boolean not null default true,
    created_by   uuid references public.employees (id) on delete set null,
    created_at   timestamptz not null default now(),
    updated_at   timestamptz not null default now()
);
create index if not exists client_outlets_client_idx on public.client_outlets (client_id);
create unique index if not exists client_outlets_swiggy_uq on public.client_outlets (swiggy_id) where swiggy_id is not null;
create unique index if not exists client_outlets_zomato_uq on public.client_outlets (zomato_id) where zomato_id is not null;

drop trigger if exists client_outlets_updated_at on public.client_outlets;
create trigger client_outlets_updated_at before update on public.client_outlets
    for each row execute function public.set_updated_at();

create or replace function public.outlet_json(p_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select jsonb_build_object(
        'id', o.id, 'client_id', o.client_id, 'client_name', c.name, 'brand_name', o.brand_name,
        'swiggy_id', o.swiggy_id, 'zomato_id', o.zomato_id, 'area', o.area, 'city', o.city,
        'notes', o.notes, 'is_active', o.is_active, 'created_at', o.created_at, 'updated_at', o.updated_at,
        'assigned_to', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = o.assigned_to),
        'created_by', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = o.created_by))
    from public.client_outlets o join public.clients c on c.id = o.client_id
    where o.id = p_id;
$$;

-- Same as before, plus outlet / brand / city summary.
create or replace function public.web_list_clients(p_actor uuid, p_include_inactive boolean default false)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.client_json(c.id) || jsonb_build_object(
               'open_tasks', (select count(*) from public.tasks t where t.client_id = c.id and t.status = 'pending'),
               'total_tasks', (select count(*) from public.tasks t where t.client_id = c.id),
               'outlet_count', (select count(*) from public.client_outlets o where o.client_id = c.id and o.is_active),
               'brand_count', (select count(distinct lower(o.brand_name)) from public.client_outlets o
                                where o.client_id = c.id and o.is_active),
               'swiggy_count', (select count(*) from public.client_outlets o
                                 where o.client_id = c.id and o.is_active and o.swiggy_id is not null),
               'zomato_count', (select count(*) from public.client_outlets o
                                 where o.client_id = c.id and o.is_active and o.zomato_id is not null),
               'cities', (select coalesce(jsonb_agg(distinct o.city), '[]'::jsonb) from public.client_outlets o
                           where o.client_id = c.id and o.is_active and o.city is not null),
               'assigned_users', (select coalesce(jsonb_agg(distinct e.name), '[]'::jsonb)
                                    from public.client_outlets o join public.employees e on e.id = o.assigned_to
                                   where o.client_id = c.id and o.is_active),
               'created_by', (select jsonb_build_object('id', e.id, 'name', e.name)
                                from public.employees e where e.id = c.created_by),
               'updated_at', c.updated_at)
             order by lower(c.name)), '[]'::jsonb)
    from public.clients c
    where exists (select 1 from public.employees a where a.id = p_actor and a.is_active)
      and (c.is_active or (p_include_inactive and
           exists (select 1 from public.employees a where a.id = p_actor and a.role = 'admin')));
$$;

-- Any active employee may read outlets (like clients). p_client null = all clients.
create or replace function public.web_list_outlets(p_actor uuid, p_client uuid default null,
                                                   p_include_inactive boolean default false)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_agg(public.outlet_json(o.id) order by lower(c.name), lower(o.brand_name), lower(coalesce(o.area, ''))),
                    '[]'::jsonb)
    from public.client_outlets o join public.clients c on c.id = o.client_id
    where exists (select 1 from public.employees a where a.id = p_actor and a.is_active)
      and (p_client is null or o.client_id = p_client)
      and (o.is_active or p_include_inactive);
$$;

-- Admin only. p_data keys: id?, client_id, brand_name, swiggy_id, zomato_id, area, city, assigned_to, notes, is_active
create or replace function public.web_upsert_outlet(p_actor uuid, p_data jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id      uuid := nullif(p_data->>'id', '')::uuid;
    v_client  uuid := nullif(p_data->>'client_id', '')::uuid;
    v_assign  uuid := nullif(p_data->>'assigned_to', '')::uuid;
    v_swiggy  text := nullif(regexp_replace(coalesce(p_data->>'swiggy_id', ''), '\s', '', 'g'), '');
    v_zomato  text := nullif(regexp_replace(coalesce(p_data->>'zomato_id', ''), '\s', '', 'g'), '');
begin
    if not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if v_client is null or not exists (select 1 from public.clients where id = v_client) then
        return jsonb_build_object('ok', false, 'error', 'invalid_client');
    end if;
    if v_assign is not null and not exists (select 1 from public.employees where id = v_assign and is_active) then
        return jsonb_build_object('ok', false, 'error', 'unknown_assignee');
    end if;
    begin
        if v_id is null then
            insert into public.client_outlets (client_id, brand_name, swiggy_id, zomato_id, area, city, assigned_to,
                                               notes, is_active, created_by)
            values (v_client, btrim(p_data->>'brand_name'), v_swiggy, v_zomato,
                    nullif(btrim(coalesce(p_data->>'area', '')), ''), nullif(btrim(coalesce(p_data->>'city', '')), ''),
                    v_assign, nullif(btrim(coalesce(p_data->>'notes', '')), ''),
                    coalesce((p_data->>'is_active')::boolean, true), p_actor)
            returning id into v_id;
            perform public.log_activity(null, 'outlet_created', p_actor, jsonb_build_object('outlet_id', v_id));
        else
            update public.client_outlets
               set client_id = v_client, brand_name = btrim(p_data->>'brand_name'), swiggy_id = v_swiggy,
                   zomato_id = v_zomato, area = nullif(btrim(coalesce(p_data->>'area', '')), ''),
                   city = nullif(btrim(coalesce(p_data->>'city', '')), ''), assigned_to = v_assign,
                   notes = nullif(btrim(coalesce(p_data->>'notes', '')), ''),
                   is_active = coalesce((p_data->>'is_active')::boolean, is_active)
             where id = v_id;
            if not found then
                return jsonb_build_object('ok', false, 'error', 'not_found');
            end if;
            perform public.log_activity(null, 'outlet_updated', p_actor, jsonb_build_object('outlet_id', v_id));
        end if;
    exception
        when unique_violation then
            return jsonb_build_object('ok', false, 'error', 'duplicate_platform_id', 'detail', sqlerrm);
        when check_violation or not_null_violation then
            return jsonb_build_object('ok', false, 'error', 'invalid', 'detail', sqlerrm);
    end;
    return jsonb_build_object('ok', true, 'outlet', public.outlet_json(v_id));
end;
$$;

-- Admin only. Bulk import rows exported from the client Excel sheet. Each row:
-- {client_name, brand_name, swiggy_id, zomato_id, area, city, assigned_user}
-- Creates missing clients; matches an existing outlet by Swiggy ID, then Zomato ID, then
-- client + brand + area; updates it, otherwise inserts. Never deletes anything.
create or replace function public.web_import_outlets(p_actor uuid, p_rows jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    r          jsonb;
    i          int := 0;
    v_client   uuid;
    v_outlet   uuid;
    v_assign   uuid;
    v_swiggy   text;
    v_zomato   text;
    v_brand    text;
    v_area     text;
    v_cname    text;
    v_res      jsonb;
    c_new      int := 0;
    o_new      int := 0;
    o_upd      int := 0;
    v_errors   jsonb := '[]'::jsonb;
begin
    if not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then
        return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;

    for r in select * from jsonb_array_elements(p_rows) loop
        i := i + 1;
        v_cname  := nullif(btrim(coalesce(r->>'client_name', '')), '');
        v_brand  := coalesce(nullif(btrim(coalesce(r->>'brand_name', '')), ''), v_cname);
        v_swiggy := nullif(regexp_replace(coalesce(r->>'swiggy_id', ''), '\D', '', 'g'), '');
        v_zomato := nullif(regexp_replace(coalesce(r->>'zomato_id', ''), '\D', '', 'g'), '');
        v_area   := nullif(btrim(coalesce(r->>'area', '')), '');
        if v_cname is null then
            v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Client name is empty');
            continue;
        end if;

        select id into v_client from public.clients where lower(btrim(name)) = lower(v_cname);
        if v_client is null then
            begin
                insert into public.clients (name, created_by) values (v_cname, p_actor) returning id into v_client;
                c_new := c_new + 1;
            exception when check_violation then
                v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Client name is too long');
                continue;
            end;
        end if;

        v_assign := null;
        if nullif(btrim(coalesce(r->>'assigned_user', '')), '') is not null then
            select id into v_assign from public.employees
             where is_active and (lower(name) = lower(btrim(r->>'assigned_user'))
                                  or lower(coalesce(email, '')) = lower(btrim(r->>'assigned_user')))
             limit 1;
        end if;

        v_outlet := null;
        if v_swiggy is not null then
            select id into v_outlet from public.client_outlets where swiggy_id = v_swiggy;
        end if;
        if v_outlet is null and v_zomato is not null then
            select id into v_outlet from public.client_outlets where zomato_id = v_zomato;
        end if;
        if v_outlet is null then
            select id into v_outlet from public.client_outlets
             where client_id = v_client and lower(brand_name) = lower(v_brand)
               and lower(coalesce(area, '')) = lower(coalesce(v_area, ''))
             limit 1;
        end if;

        v_res := public.web_upsert_outlet(p_actor, jsonb_build_object(
            'id', v_outlet, 'client_id', v_client, 'brand_name', v_brand, 'swiggy_id', v_swiggy,
            'zomato_id', v_zomato, 'area', v_area, 'city', r->>'city',
            'assigned_to', coalesce(v_assign, (select assigned_to from public.client_outlets where id = v_outlet)),
            'notes', (select notes from public.client_outlets where id = v_outlet),
            'is_active', true));
        if (v_res->>'ok')::boolean then
            if v_outlet is null then o_new := o_new + 1; else o_upd := o_upd + 1; end if;
        else
            v_errors := v_errors || jsonb_build_object('row', i, 'message',
                case v_res->>'error' when 'duplicate_platform_id' then 'Swiggy or Zomato ID already used by another outlet'
                                     else 'Some values are not valid' end);
        end if;
    end loop;

    perform public.log_activity(null, 'outlets_imported', p_actor,
        jsonb_build_object('clients_created', c_new, 'outlets_created', o_new, 'outlets_updated', o_upd));
    return jsonb_build_object('ok', true, 'clients_created', c_new, 'outlets_created', o_new,
                              'outlets_updated', o_upd, 'errors', v_errors);
end;
$$;

-- ================================================================ login events (Admin screens)
-- Records that an Admin emailed a reset link (the link itself is created and sent by Supabase).
create or replace function public.web_log_login_event(p_actor uuid, p_employee uuid, p_event text)
returns jsonb
language plpgsql
set search_path = public
as $$
begin
    if not exists (select 1 from public.employees where id = p_actor and is_active and role = 'admin') then
        return jsonb_build_object('ok', false, 'error', 'forbidden');
    end if;
    if p_event not in ('reset_email_sent', 'login_created') then
        return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    perform public.log_activity(null, p_event, p_actor, jsonb_build_object('employee_id', p_employee));
    return jsonb_build_object('ok', true);
end;
$$;

-- Admin only: per employee, when the password was last reset or changed, and when a reset
-- email was last sent. Dates only; nothing about the password itself.
create or replace function public.web_login_events(p_actor uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_object_agg(x.emp, jsonb_build_object(
               'last_password_reset_at', x.last_reset, 'last_reset_email_at', x.last_mail)), '{}'::jsonb)
    from (
        select l.metadata->>'employee_id' as emp,
               max(l.created_at) filter (where l.action in ('temporary_password_set', 'password_changed')) as last_reset,
               max(l.created_at) filter (where l.action = 'reset_email_sent') as last_mail
          from public.task_activity_logs l
         where l.task_id is null
           and l.action in ('temporary_password_set', 'password_changed', 'reset_email_sent')
           and l.metadata ? 'employee_id'
         group by 1
    ) x
    where exists (select 1 from public.employees a where a.id = p_actor and a.is_active and a.role = 'admin');
$$;

-- ================================================================ WhatsApp: resend as template after 131047
alter table public.task_notifications add column if not exists force_template boolean not null default false;

create or replace function public.notification_json(p_notification_id uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
    select jsonb_build_object(
        'id', n.id, 'task_id', n.task_id, 'kind', n.kind, 'status', n.status,
        'recipient_number', n.recipient_number, 'attempt_count', n.attempt_count,
        'next_attempt_at', n.next_attempt_at, 'wa_message_id', n.wa_message_id,
        'force_template', n.force_template,
        'recipient', public.employee_json(n.recipient_id),
        'task', public.task_json(n.task_id))
    from public.task_notifications n where n.id = p_notification_id;
$$;

-- Meta accepted a free-form message, then reported 131047 (24-hour window closed). Put the
-- notification back in the queue ONCE, marked to go out as the approved template.
-- Returns the notification id, or null when it does not qualify.
create or replace function public.requeue_as_template(p_wa_message_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
    v_id uuid;
begin
    update public.task_notifications n
       set status = 'queued', force_template = true, next_attempt_at = now(), lease_until = null,
           wa_message_id = null, failed_at = null
      from public.tasks t
     where n.wa_message_id = p_wa_message_id and t.id = n.task_id
       and n.status = 'failed' and n.channel = 'text' and not n.force_template
       and n.kind <> 'completion_ack' and t.status = 'pending'
    returning n.id into v_id;
    if v_id is not null then
        perform public.log_activity(n.task_id, 'resend_as_template', null, jsonb_build_object('kind', n.kind))
           from public.task_notifications n where n.id = v_id;
    end if;
    return to_jsonb(v_id);
end;
$$;

-- Same as before, plus recipient_number (the "To number" in the message details).
create or replace function public.web_list_notifications(p_actor uuid, p_filters jsonb default '{}'::jsonb,
                                                         p_limit integer default 100, p_offset integer default 0)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
    v_actor public.employees;
    v_f     jsonb := coalesce(p_filters, '{}'::jsonb);
    v_kind  text := coalesce(nullif(v_f->>'kind', ''), 'all');
    v_total bigint;
    v_rows  jsonb;
begin
    select * into v_actor from public.employees where id = p_actor and is_active;
    if v_actor.id is null then
        return jsonb_build_object('total', 0, 'rows', '[]'::jsonb);
    end if;

    with vis as (
        select n.* from public.task_notifications n join public.tasks t on t.id = n.task_id
        where (v_actor.role = 'admin' or t.assigned_to = v_actor.id or t.assigned_by = v_actor.id
               or t.assigned_to in (select public.subordinate_ids(v_actor.id)))
          and (v_kind = 'all'
               or (v_kind = 'reminder' and n.kind like 'reminder_%')
               or (v_kind = 'escalation' and n.kind = 'escalation')
               or (v_kind = 'assignment' and n.kind = 'assignment'))
          and (nullif(v_f->>'status', '') is null or n.status = v_f->>'status')
          and (nullif(v_f->>'task_id', '') is null or n.task_id = (v_f->>'task_id')::uuid)
          and (nullif(v_f->>'date_from', '') is null or n.created_at >= (v_f->>'date_from')::timestamptz)
          and (nullif(v_f->>'date_to', '') is null or n.created_at < (v_f->>'date_to')::timestamptz)
    )
    select (select count(*) from vis),
           coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb)
      into v_total, v_rows
      from (select v.created_at, jsonb_build_object(
                'id', v.id, 'kind', v.kind, 'status', v.status, 'channel', v.channel,
                'attempt_count', v.attempt_count, 'last_error', v.last_error, 'wa_message_id', v.wa_message_id,
                'created_at', v.created_at, 'sent_at', v.sent_at, 'delivered_at', v.delivered_at,
                'read_at', v.read_at, 'failed_at', v.failed_at, 'recipient_number', v.recipient_number,
                'force_template', v.force_template,
                'recipient', (select jsonb_build_object('id', e.id, 'name', e.name) from public.employees e where e.id = v.recipient_id),
                'task', (select jsonb_build_object('id', t.id, 'short_ref', t.short_ref, 'title', t.title)
                           from public.tasks t where t.id = v.task_id)) as j
            from vis v order by v.created_at desc
            limit greatest(1, least(coalesce(p_limit, 100), 500)) offset greatest(coalesce(p_offset, 0), 0)) x;

    return jsonb_build_object('total', coalesce(v_total, 0), 'rows', v_rows);
end;
$$;

-- ================================================================ security (same model as 005 / 008)
alter table public.client_outlets enable row level security;

revoke all on public.client_outlets from anon, authenticated;
grant all on public.client_outlets to service_role;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
grant execute on function public.current_employee_id(), public.rls_can_view_task(uuid),
                          public.rls_can_view_employee(uuid), public.rls_is_admin()
    to authenticated;

notify pgrst, 'reload schema';
