-- Lembretes por notificação (Web Push).
-- Chaves VAPID do servidor: geradas na primeira vez e guardadas aqui (o backup as leva junto, criptografadas).
create table app_secrets (
  name text primary key,
  value text not null
);
grant select, insert on app_secrets to app_runtime;

create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on push_subscriptions (user_id);
alter table push_subscriptions enable row level security;
alter table push_subscriptions force row level security;
create policy tenant_isolation on push_subscriptions
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
grant select, insert, delete on push_subscriptions to app_runtime;

-- Um aviso por pessoa por dia.
create table push_sent (
  user_id uuid not null references users (id) on delete cascade,
  sent_on date not null,
  primary key (user_id, sent_on)
);
alter table push_sent enable row level security;
alter table push_sent force row level security;
create policy tenant_isolation on push_sent
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
grant select, insert on push_sent to app_runtime;

-- O agendador precisa enxergar todas as pessoas de uma vez, o que o RLS não deixa. Esta função (dona do
-- banco) devolve só o necessário para avisar: aparelho e um resumo das contas a pagar de hoje, de amanhã
-- e atrasadas há até 7 dias, de quem ainda não foi avisado hoje.
create function push_due_targets(today date)
returns table (user_id uuid, endpoint text, p256dh text, auth text, due_count int, overdue_count int, due_cents bigint, names text)
language sql
security definer
set search_path = public, pg_temp
as $$
  with due as (
    select c.user_id, i.amount_cents, c.name, i.due_on
    from installments i join contracts c on c.id = i.contract_id
    where i.status = 'pending' and c.status = 'active' and c.direction = 'payable'
      and i.due_on <= today + 1 and i.due_on >= today - 7
  ), agg as (
    select d.user_id,
           count(*)::int as due_count,
           count(*) filter (where d.due_on < today)::int as overdue_count,
           sum(d.amount_cents)::bigint as due_cents,
           string_agg(d.name, ', ' order by d.due_on, d.name) as names
    from due d group by d.user_id
  )
  select s.user_id, s.endpoint, s.p256dh, s.auth, a.due_count, a.overdue_count, a.due_cents, a.names
  from agg a join push_subscriptions s on s.user_id = a.user_id
  where not exists (select 1 from push_sent p where p.user_id = a.user_id and p.sent_on = today)
$$;
revoke all on function push_due_targets(date) from public;
grant execute on function push_due_targets(date) to app_runtime;
