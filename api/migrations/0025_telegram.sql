-- Telegram: registrar ganhos e gastos por mensagem, sem abrir o app.
-- O webhook não tem sessão de usuário, então a busca por chat usa funções do dono do banco
-- que devolvem só o id do usuário e nada mais (mesmo padrão do push).

create table telegram_links (
  user_id uuid primary key references users (id) on delete cascade,
  chat_id bigint not null unique,
  linked_at timestamptz not null default now()
);
create table telegram_link_codes (
  user_id uuid primary key references users (id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null
);

do $$
declare t text;
begin
  foreach t in array array['telegram_links', 'telegram_link_codes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy owner_only on %I
         using (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)
         with check (user_id = nullif(current_setting(''app.user_id'', true), '''')::uuid)', t);
  end loop;
end $$;
grant select, insert, update, delete on telegram_links, telegram_link_codes to app_runtime;

create function telegram_find_user(chat bigint)
returns uuid language sql security definer set search_path = public, pg_temp
as $$ select user_id from telegram_links where chat_id = chat $$;
revoke all on function telegram_find_user(bigint) from public;
grant execute on function telegram_find_user(bigint) to app_runtime;

-- Usa o código uma única vez: confere o prazo, liga o chat ao usuário e apaga o código.
create function telegram_claim_code(hash text, chat bigint)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare uid uuid;
begin
  select user_id into uid from telegram_link_codes where code_hash = hash and expires_at > now() for update;
  if uid is null then return null; end if;
  delete from telegram_link_codes where user_id = uid;
  delete from telegram_links where user_id = uid or chat_id = chat;
  insert into telegram_links (user_id, chat_id) values (uid, chat);
  return uid;
end $$;
revoke all on function telegram_claim_code(text, bigint) from public;
grant execute on function telegram_claim_code(text, bigint) to app_runtime;
