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

create table if not exists idempotency_keys (
    user_id text not null,
    endpoint text not null,
    key text not null,
    request text not null,
    response_body jsonb,
    response_status int,
    primary key (user_id, endpoint, key)
);

-- seed data
insert into products (name, price, total, available)
select 'Flash Runner', 12000, 100, 100
where not exists (select 1 from products);