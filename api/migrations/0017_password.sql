-- Senha opcional, além da passkey. Guardamos só o hash (scrypt).
alter table users add column password_hash text;
