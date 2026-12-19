-- Aplicações e resgates que vêm do extrato guardam o identificador do banco, para não duplicar.
alter table investment_movements add column external_id text;
create unique index investment_movements_external_idx
  on investment_movements (user_id, external_id) where external_id is not null;
