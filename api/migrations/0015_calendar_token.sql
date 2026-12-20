-- Link secreto do calendário (webcal): guardamos só o hash do código, como numa senha.
alter table users add column calendar_token_hash text;
create unique index users_calendar_token_idx on users (calendar_token_hash) where calendar_token_hash is not null;
