-- Administração: quem é admin e contas bloqueadas.
-- is_admin só muda direto no banco (não existe rota para isso). blocked_at != null bloqueia entrada e derruba sessões.
alter table users add column is_admin boolean not null default false;
alter table users add column blocked_at timestamptz;
