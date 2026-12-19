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
    state text not null default 'HELD' check (state in ('HELD', 'PAYMENT_PENDING', 'CONFIRMED', 'RELEASED', 'EXPIRED', 'FAILED', 'REFUNDED')),
    expires_at timestamptz not null,
    quantity int not null check (quantity > 0),
    created_at timestamptz not null default now()
);

-- the expiry job looks up holds by expires_at
create index if not exists reservations_expiring on reservations (expires_at) where state in ('HELD', 'PAYMENT_PENDING');

-- every state change, never edited or deleted (trigger below)
create table if not exists audit_log (
    id serial primary key,
    reservation_id int not null references reservations(id),
    from_state text,
    to_state text not null,
    reason text not null,
    created_at timestamptz not null default now()
);

create or replace function audit_log_append_only() returns trigger as $$
begin
    raise exception 'audit_log is append only';
end;
$$ language plpgsql;

drop trigger if exists audit_log_no_changes on audit_log;
create trigger audit_log_no_changes before update or delete on audit_log
    for each row execute function audit_log_append_only();

create table if not exists idempotency_keys (
    user_id text not null,
    endpoint text not null,
    key text not null,
    request text not null,
    response_body jsonb,
    response_status int,
    primary key (user_id, endpoint, key)
);

-- which payment try is the latest. bumped on every checkout
alter table reservations add column if not exists payment_attempt int not null default 0;

-- the provider can send the same webhook twice, we handle each event id once
create table if not exists webhook_events (
    event_id text primary key,
    received_at timestamptz not null default now()
);

-- live updates: postgres tells the server whenever stock or a reservation changes
create or replace function notify_stock() returns trigger as $$
begin
    perform pg_notify('stock', json_build_object('id', new.id, 'available', new.available, 'held', new.held, 'sold', new.sold)::text);
    return new;
end;
$$ language plpgsql;

drop trigger if exists stock_changed on products;
create trigger stock_changed after update on products
    for each row execute function notify_stock();

create or replace function notify_reservation() returns trigger as $$
begin
    perform pg_notify('reservations', json_build_object('id', new.id, 'state', new.state)::text);
    return new;
end;
$$ language plpgsql;

drop trigger if exists reservation_changed on reservations;
create trigger reservation_changed after insert or update on reservations
    for each row execute function notify_reservation();

-- seed data
insert into products (name, price, total, available)
select 'Limited Edition Hoodie', 12000, 100, 100
where not exists (select 1 from products);