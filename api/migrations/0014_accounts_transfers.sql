-- Várias contas: apagar conta vazia e transferências entre contas (não contam como entrada nem saída).
alter table wallets drop constraint wallets_user_id_kind_key;
grant delete on wallets to app_runtime;

create table transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  from_wallet_id uuid not null references wallets (id),
  to_wallet_id uuid not null references wallets (id),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 1000000000),
  occurred_on date not null,
  note text check (note is null or length(note) <= 120),
  created_at timestamptz not null default now(),
  check (from_wallet_id <> to_wallet_id)
);
create index transfers_user_idx on transfers (user_id, occurred_on);

alter table transfers enable row level security;
alter table transfers force row level security;
create policy transfers_owner on transfers
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
grant select, insert, delete on transfers to app_runtime;
