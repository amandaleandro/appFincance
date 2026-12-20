-- "Não é o mesmo lançamento": quando a pessoa diz isso na importação, o app não junta os dois automaticamente depois.
alter table transactions add column keep_separate boolean not null default false;
