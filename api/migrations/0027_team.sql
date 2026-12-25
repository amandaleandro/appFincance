-- Equipe: outras pessoas entram com o próprio login e veem os mesmos dados do dono da conta.
-- Os dados continuam sendo do dono (user_id das tabelas financeiras), então a RLS não muda.

-- Cada login participa de uma conta só. Quem está aqui não tem dados financeiros próprios.
create table team_members (
  member_id uuid primary key references users (id) on delete cascade,
  owner_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  check (member_id <> owner_id)
);
create index team_members_owner_idx on team_members (owner_id);

-- Convite de uso único. Só o sha256 do código é guardado; o link aparece uma vez para o dono.
create table team_invites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users (id) on delete cascade,
  token_hash text not null unique,
  label text not null,
  role text not null check (role in ('editor', 'viewer')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index team_invites_owner_idx on team_invites (owner_id);

-- Como sessions e passkey_credentials: são consultadas antes de existir um app.user_id,
-- por isso não têm RLS. As rotas filtram sempre por owner_id.
grant select, insert, update, delete on team_members, team_invites to app_runtime;

-- Apagar o dono apaga também os logins da equipe, que não servem para mais nada.
create function delete_team_logins() returns trigger language plpgsql as $$
begin
  delete from users where id in (select member_id from team_members where owner_id = old.id);
  return old;
end $$;
create trigger users_delete_team before delete on users for each row execute function delete_team_logins();

-- user_id é quem fez; owner_id é de quem são os dados (vazio nos registros antigos).
alter table audit_log add column owner_id uuid;
