-- Categoria opcional da Agenda: o lançamento criado ao pagar/receber já nasce categorizado.
alter table contracts add column category_id uuid references categories (id) on delete set null;
