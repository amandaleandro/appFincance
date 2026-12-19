-- Regras que o app aprende: "descrição parecida com X -> categoria Y".
create table category_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  pattern text not null check (length(pattern) between 4 and 80),
  category_id uuid not null references categories (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, pattern)
);
create index category_rules_user_idx on category_rules (user_id);

alter table category_rules enable row level security;
alter table category_rules force row level security;
create policy tenant_isolation on category_rules
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);

grant select, insert, update, delete on category_rules to app_runtime;
