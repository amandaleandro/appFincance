-- Códigos de recuperação: entrada de emergência quando todos os aparelhos foram perdidos.
-- Só o hash SHA-256 fica no banco (os códigos têm 100 bits de entropia); cada código vale uma vez.
create table recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, code_hash)
);
grant select, insert, update, delete on recovery_codes to app_runtime;
