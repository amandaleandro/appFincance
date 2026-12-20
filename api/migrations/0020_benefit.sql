-- Vale alimentação/refeição: uma conta de benefício. Fica fora do saldo total (só serve para comida).
alter table wallets add column is_benefit boolean not null default false;
