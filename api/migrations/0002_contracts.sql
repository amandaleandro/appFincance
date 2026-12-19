-- Fase 2: contratos (atléticas, fornecedores) e suas parcelas a receber ou a pagar.

alter table transactions drop constraint transactions_source_check;
alter table transactions
  add constraint transactions_source_check check (source in ('manual', 'charge', 'import', 'installment'));

create table contracts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  counterparty text check (counterparty is null or length(counterparty) <= 120),
  direction text not null check (direction in ('receivable', 'payable')),
  status text not null default 'active' check (status in ('active', 'closed', 'canceled')),
  notes text check (notes is null or length(notes) <= 500),
  created_at timestamptz not null default now(),
  unique (user_id, id)
);
create index contracts_user_idx on contracts (user_id, created_at desc);

create table installments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  contract_id uuid not null,
  number int not null check (number > 0),
  due_on date not null,
  amount_cents bigint not null check (amount_cents > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'canceled')),
  paid_on date,
  transaction_id uuid,
  created_at timestamptz not null default now(),
  unique (contract_id, number),
  unique (user_id, id),
  foreign key (user_id, contract_id) references contracts (user_id, id),
  foreign key (user_id, transaction_id) references transactions (user_id, id)
);
create index installments_user_due_idx on installments (user_id, due_on);

do $$
declare
  t text;
begin
  foreach t in array array['contracts', 'installments']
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

-- Sem DELETE: contrato e parcela saem por cancelamento, que preserva o histórico.
grant select, insert, update on contracts, installments to app_runtime;
