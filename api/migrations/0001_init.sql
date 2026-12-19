-- Esquema inicial.
--
-- Segurança por camadas:
--   1. O app conecta como `app_runtime` (sem superuser, sem BYPASSRLS).
--   2. Toda tabela financeira tem RLS FORÇADA, filtrada por `app.user_id`
--      (definido a cada transação pelo backend). Sem `app.user_id`, nenhuma linha aparece.
--   3. Chaves estrangeiras compostas (user_id, id) impedem referenciar linhas de outro usuário.
--   4. Valores em centavos (bigint), sempre positivos; o tipo (income/expense) dá o sinal.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_runtime') then
    create role app_runtime login nosuperuser nobypassrls noinherit;
  end if;
end $$;

-- ---------------------------------------------------------------- autenticação

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  display_name text not null,
  created_at timestamptz not null default now()
);
create unique index users_email_key on users (lower(email));

create table passkey_credentials (
  id text primary key, -- credential id em base64url
  user_id uuid not null references users (id) on delete cascade,
  public_key bytea not null,
  counter bigint not null default 0,
  transports text[] not null default '{}',
  label text not null default 'Passkey',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index passkey_credentials_user_idx on passkey_credentials (user_id);

create table webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('register', 'login', 'add')),
  challenge text not null,
  user_id uuid,
  email text,
  display_name text,
  expires_at timestamptz not null
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique, -- sha256 do token; o token em si nunca é guardado
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index sessions_user_idx on sessions (user_id);

-- ---------------------------------------------------------------- dados financeiros

create table wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('business', 'personal')),
  name text not null,
  created_at timestamptz not null default now(),
  unique (user_id, kind),
  unique (user_id, id)
);

create table categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  kind text not null check (kind in ('income', 'expense')),
  created_at timestamptz not null default now(),
  unique (user_id, kind, name),
  unique (user_id, id)
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  wallet_id uuid not null,
  category_id uuid,
  kind text not null check (kind in ('income', 'expense')),
  amount_cents bigint not null check (amount_cents > 0),
  occurred_on date not null,
  description text not null default '' check (length(description) <= 200),
  source text not null default 'manual' check (source in ('manual', 'charge', 'import')),
  external_id text, -- ex.: FITID do OFX, ou charge:<id>; evita duplicar ao reimportar
  created_at timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, wallet_id) references wallets (user_id, id),
  foreign key (user_id, category_id) references categories (user_id, id)
);
create unique index transactions_external_key
  on transactions (user_id, wallet_id, external_id) where external_id is not null;
create index transactions_user_date_idx on transactions (user_id, occurred_on desc);

create table students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  phone text check (phone is null or length(phone) <= 30),
  plan_name text not null default 'Mensal' check (length(plan_name) between 1 and 60),
  amount_cents bigint not null check (amount_cents >= 0),
  billing_day smallint not null check (billing_day between 1 and 28),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);

create table charges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  student_id uuid not null,
  due_on date not null,
  amount_cents bigint not null check (amount_cents >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'canceled')),
  paid_on date,
  transaction_id uuid,
  created_at timestamptz not null default now(),
  unique (student_id, due_on),
  unique (user_id, id),
  foreign key (user_id, student_id) references students (user_id, id),
  foreign key (user_id, transaction_id) references transactions (user_id, id)
);
create index charges_user_due_idx on charges (user_id, due_on);

-- Log de auditoria: o runtime só consegue inserir (append-only).
create table audit_log (
  id bigint generated always as identity primary key,
  user_id uuid,
  action text not null,
  entity text,
  entity_id text,
  meta jsonb not null default '{}',
  ip text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- RLS

do $$
declare
  t text;
begin
  foreach t in array array['wallets', 'categories', 'transactions', 'students', 'charges']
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

-- ---------------------------------------------------------------- permissões do runtime

grant usage on schema public to app_runtime;

grant select, insert, update on users to app_runtime;
grant select, insert, update, delete on passkey_credentials, webauthn_challenges, sessions to app_runtime;

grant select, insert, update on wallets, categories, students, charges to app_runtime;
grant select, insert, update, delete on transactions to app_runtime;

grant insert on audit_log to app_runtime;
