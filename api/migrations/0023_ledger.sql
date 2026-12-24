-- Backend v2: livro-razão único.
-- Toda movimentação de dinheiro é uma linha em `entries` (positivo entra, negativo sai).
-- Saldo, extrato, metas e investimentos são consultas sobre ela, sem tabelas paralelas.
-- As tabelas antigas continuam intactas até a migração dos dados ser conferida.

create table accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 40),
  kind text not null check (kind in ('checking', 'cash', 'card', 'benefit', 'investment', 'goal')),
  opening_cents bigint not null default 0 check (abs(opening_cents) <= 1000000000000),
  card_closing_day int check (card_closing_day between 1 and 31),
  card_due_day int check (card_due_day between 1 and 31),
  target_cents bigint check (target_cents is null or target_cents > 0),
  target_on date,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, id),
  check (kind <> 'card' or (card_closing_day is not null and card_due_day is not null)),
  check (kind = 'goal' or (target_cents is null and target_on is null))
);
create index accounts_user_idx on accounts (user_id, created_at);

create table entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  account_id uuid not null,
  occurred_on date not null,
  amount_cents bigint not null check (amount_cents <> 0 and abs(amount_cents) <= 1000000000),
  kind text not null default 'normal' check (kind in ('normal', 'transfer', 'yield')),
  category_id uuid,
  description text not null default '' check (length(description) <= 200),
  transfer_id uuid,
  external_id text,
  keep_separate boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (user_id, account_id) references accounts (user_id, id) on delete restrict,
  check (kind <> 'transfer' or transfer_id is not null)
);
create index entries_account_idx on entries (user_id, account_id, occurred_on);
create index entries_day_idx on entries (user_id, occurred_on);
create index entries_transfer_idx on entries (transfer_id) where transfer_id is not null;
create unique index entries_external_key on entries (user_id, account_id, external_id) where external_id is not null;

do $$
declare t text;
begin
  foreach t in array array['accounts', 'entries'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy owner_only on %I
         using (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
         with check (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)', t);
  end loop;
end $$;

grant select, insert, update, delete on accounts, entries to app_runtime;
