-- Backend v2: "contas a pagar e a receber" (antes "contratos") e suas parcelas.
-- Pagar uma parcela cria uma movimentação no livro-razão; desfazer apaga essa movimentação.

create table bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  who text check (who is null or length(who) <= 120),
  direction text not null check (direction in ('pay', 'receive')),
  status text not null default 'active' check (status in ('active', 'done', 'canceled')),
  notes text check (notes is null or length(notes) <= 500),
  category_id uuid references categories (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create index bills_user_idx on bills (user_id, created_at);

create table bill_parts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  bill_id uuid not null,
  number int not null check (number > 0),
  due_on date not null,
  amount_cents bigint not null check (amount_cents > 0 and amount_cents <= 1000000000),
  status text not null default 'pending' check (status in ('pending', 'paid', 'canceled')),
  paid_on date,
  entry_id uuid references entries (id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (user_id, bill_id) references bills (user_id, id) on delete cascade,
  unique (bill_id, number)
);
create index bill_parts_due_idx on bill_parts (user_id, status, due_on);

do $$
declare t text;
begin
  foreach t in array array['bills', 'bill_parts'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy owner_only on %I
         using (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
         with check (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)', t);
  end loop;
end $$;

grant select, insert, update, delete on bills, bill_parts to app_runtime;
