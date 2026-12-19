-- companies using our platform. we keep only a hash of the api key
create table if not exists tenants (
    id serial primary key,
    name text not null unique,
    api_key_hash text not null unique
);

-- where a tenant wants its webhooks sent
create table if not exists endpoints (
    id serial primary key,
    tenant_id int not null references tenants(id),
    url text not null,
    event_types text[] not null default '{*}',   -- {*} = all types
    secret text not null,
    old_secret text,                             -- still valid during a rotation
    old_secret_expires_at timestamptz,
    state text not null default 'ACTIVE' check (state in ('ACTIVE', 'PAUSED')),
    failures int not null default 0              -- failures in a row, for the circuit breaker
);

-- what happened, e.g. order.paid. its id is what receivers dedupe on
create table if not exists events (
    id uuid primary key default gen_random_uuid(),
    tenant_id int not null references tenants(id),
    type text not null,
    payload jsonb not null,
    ordering_key text,
    created_at timestamptz not null default now()
);

-- the queue: one row per event per endpoint
create table if not exists deliveries (
    id bigserial primary key,
    event_id uuid not null references events(id),
    endpoint_id int not null references endpoints(id),
    tenant_id int not null,
    ordering_key text,
    status text not null default 'PENDING' check (status in ('PENDING', 'SUCCEEDED', 'DEAD')),
    attempts int not null default 0,
    next_attempt_at timestamptz not null default now(),
    unique (event_id, endpoint_id)
);

-- every http try, for the event explorer
create table if not exists attempts (
    id bigserial primary key,
    delivery_id bigint not null references deliveries(id),
    started_at timestamptz not null default now(),
    duration_ms int,
    status_code int,
    error text,
    request_headers jsonb,
    request_body text,
    response_body text
);

-- speed only: find waiting rows fast
create index if not exists deliveries_due on deliveries (tenant_id, next_attempt_at) where status = 'PENDING';
create index if not exists attempts_delivery on attempts (delivery_id);
create index if not exists attempts_recent on attempts (started_at);
create index if not exists deliveries_order on deliveries (endpoint_id, ordering_key, id) where status = 'PENDING';

-- seed: api keys are key_bookshop, key_cafe, key_megastore (megastore is the noisy one)
insert into tenants (name, api_key_hash) values
    ('bookshop', encode(sha256('key_bookshop'), 'hex')),
    ('cafe', encode(sha256('key_cafe'), 'hex')),
    ('megastore', encode(sha256('key_megastore'), 'hex'))
on conflict (name) do nothing;

insert into endpoints (tenant_id, url, secret)
select id, 'http://receiver:4100/hooks/' || name, 'whsec_' || name
from tenants
where not exists (select 1 from endpoints);
