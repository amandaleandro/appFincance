-- Aplicações e resgates passam a guardar de qual conta saiu/voltou o dinheiro (null = conta padrão, como antes).
alter table investment_movements add column wallet_id uuid references wallets(id) on delete set null;
