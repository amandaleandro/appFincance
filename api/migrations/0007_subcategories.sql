-- Subcategorias: uma categoria pode ter filhas (um nível só; a API garante).
alter table categories add column parent_id uuid references categories (id) on delete set null;
alter table categories add constraint categories_not_own_parent check (parent_id is null or parent_id <> id);
create index categories_parent_idx on categories (parent_id);
