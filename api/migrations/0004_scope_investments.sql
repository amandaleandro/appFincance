-- Fase 3 (fim): escopo das contas de planejamento e investimentos.

-- 'all' = orçamento e metas contam as duas carteiras (conta bancária única, sem classificar);
-- 'personal' = só a carteira Pessoal.
alter table users add column planning_scope text not null default 'all'
  check (planning_scope in ('all', 'personal'));

create table investments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  kind text check (kind is null or length(kind) <= 40), -- texto livre: CDB, Tesouro, caixinha...
  current_cents bigint check (current_cents is null or current_cents >= 0), -- "valor hoje", informado por ela
  current_on date,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table investment_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  investment_id uuid not null,
  kind text not null check (kind in ('deposit', 'withdrawal')),
  amount_cents bigint not null check (amount_cents > 0),
  moved_on date not null,
  created_at timestamptz not null default now(),
  foreign key (user_id, investment_id) references investments (user_id, id)
);
create index investment_movements_idx on investment_movements (investment_id, moved_on);

do $$
declare
  t text;
begin
  foreach t in array array['investments', 'investment_movements']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I
         using (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
         with check (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)',
      t
    );
  end loop;
end $$;

grant select, insert, update on investments to app_runtime;
grant select, insert, delete on investment_movements to app_runtime;
