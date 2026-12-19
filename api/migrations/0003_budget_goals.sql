-- Fase 3: orçamento por categoria e metas de economia.

create table budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  category_id uuid not null,
  limit_cents bigint not null check (limit_cents > 0),
  created_at timestamptz not null default now(),
  unique (user_id, category_id),
  foreign key (user_id, category_id) references categories (user_id, id)
);

create table goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  target_cents bigint not null check (target_cents > 0),
  target_date date not null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table goal_contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  goal_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  contributed_on date not null,
  created_at timestamptz not null default now(),
  foreign key (user_id, goal_id) references goals (user_id, id)
);
create index goal_contributions_goal_idx on goal_contributions (goal_id, contributed_on);

do $$
declare
  t text;
begin
  foreach t in array array['budgets', 'goals', 'goal_contributions']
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

-- Limite e aporte lançado errado podem ser removidos; metas saem por arquivamento.
grant select, insert, update, delete on budgets, goal_contributions to app_runtime;
grant select, insert, update on goals to app_runtime;
