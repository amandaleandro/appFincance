-- Cartão de crédito: uma conta com dia de fechamento e de vencimento. Compras entram como gasto na data da compra;
-- pagar a fatura é uma transferência de uma conta para o cartão (não conta como gasto de novo).
alter table wallets
  add column card_closing_day smallint check (card_closing_day between 1 and 28),
  add column card_due_day smallint check (card_due_day between 1 and 28),
  add constraint wallets_card_days check ((card_closing_day is null) = (card_due_day is null));
