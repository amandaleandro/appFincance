-- Saldo de partida da carteira: o saldo atual é este valor mais entradas, saídas e aplicações/resgates.
alter table wallets add column opening_cents bigint not null default 0;
