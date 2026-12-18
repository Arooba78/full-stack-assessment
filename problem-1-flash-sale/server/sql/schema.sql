create table if not exists products (
    id serial primary key,
    name text not null,
    price int not null,
    total int not null,
    available int not null check (available >= 0),
    held int not null default 0,
    sold int not null default 0,
    check (available + held + sold = total)
);

create table if not exists reservations (
    id serial primary key,
    user_id text not null,
    product_id int not null references products(id),
    state text not null default 'HELD',
    expires_at timestamptz not null,
    quantity int not null check (quantity > 0),
    created_at timestamptz not null default now()
);

-- seed: one product, only if the table is empty
insert into products (name, price, total, available)
select 'Flash Runner', 12000, 100, 100
where not exists (select 1 from products);