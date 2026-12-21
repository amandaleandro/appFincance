-- Tentativas erradas de senha, guardadas no banco para o bloqueio sobreviver a reinício do servidor.
-- A chave é um hash do e-mail (não guarda o e-mail). Sem dado pessoal, por isso fica fora do RLS.
create table login_attempts (
  key text primary key,
  fails integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
grant select, insert, update, delete on login_attempts to app_runtime;
