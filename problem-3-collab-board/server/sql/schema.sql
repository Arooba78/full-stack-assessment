-- demo users. there is no login: the page sends x-user-id (like problem 1)
create table if not exists users (
    id text primary key,
    name text not null
);

-- seq = number of the last change applied to this board (the server hands them out 1, 2, 3...)
create table if not exists boards (
    id serial primary key,
    title text not null,
    seq bigint not null default 0
);

-- who can do what on which board. checked on the server for every change
create table if not exists board_members (
    board_id int not null references boards(id),
    user_id text not null references users(id),
    role text not null check (role in ('owner', 'editor', 'viewer')),
    primary key (board_id, user_id)
);

-- ids are made by the browser (so a card made offline already has its id).
-- deleted rows stay as "tombstones", so history still makes sense and a delete can be undone
create table if not exists columns (
    id text primary key,
    board_id int not null references boards(id),
    title text not null,
    position double precision not null,
    deleted boolean not null default false
);

create table if not exists cards (
    id text primary key,
    board_id int not null references boards(id),
    column_id text not null references columns(id),
    title text not null,
    description text not null default '',
    assignee text,
    due_date date,
    position double precision not null,
    deleted boolean not null default false
);

create table if not exists ops (
    board_id int not null references boards(id),
    seq bigint not null,
    op_id text not null unique,
    user_id text not null references users(id),
    type text not null,
    data jsonb not null,
    created_at timestamptz not null default now(),
    primary key (board_id, seq)
);

create index if not exists cards_board on cards (board_id);
create index if not exists ops_card on ops ((data ->> 'cardId'));

insert into users (id, name) values
    ('ali', 'Ali'), ('sara', 'Sara'), ('omar', 'Omar')
on conflict (id) do nothing;

-- board 1: a small board for the demo. board 2: 5,000 cards for the speed test
insert into boards (id, title) values (1, 'Product launch'), (2, 'Big board (5,000 cards)')
on conflict (id) do nothing;
select setval('boards_id_seq', (select max(id) from boards));

-- ali owns both, sara can edit, omar can only look
insert into board_members (board_id, user_id, role)
select b, u, r from (values ('ali', 'owner'), ('sara', 'editor'), ('omar', 'viewer')) m(u, r), generate_series(1, 2) b
on conflict do nothing;

insert into columns (id, board_id, title, position) values
    ('b1-todo', 1, 'To do', 1), ('b1-doing', 1, 'Doing', 2), ('b1-done', 1, 'Done', 3),
    ('b2-c1', 2, 'Backlog', 1), ('b2-c2', 2, 'To do', 2), ('b2-c3', 2, 'Doing', 3),
    ('b2-c4', 2, 'Review', 4), ('b2-c5', 2, 'Done', 5)
on conflict (id) do nothing;

insert into cards (id, board_id, column_id, title, description, assignee, position) values
    ('b1-1', 1, 'b1-todo', 'Write launch email', 'Short, **friendly**, link to the pricing page.', 'sara', 1),
    ('b1-2', 1, 'b1-todo', 'Pick a launch date', '', 'ali', 2),
    ('b1-3', 1, 'b1-todo', 'Update pricing page', '', null, 3),
    ('b1-4', 1, 'b1-doing', 'Record demo video', 'Max 2 minutes.', 'ali', 1),
    ('b1-5', 1, 'b1-doing', 'Fix signup bug', 'Happens on Safari only.', 'sara', 2),
    ('b1-6', 1, 'b1-done', 'Design the logo', '', 'omar', 1)
on conflict (id) do nothing;

-- 1,000 cards in each of the 5 columns of board 2
insert into cards (id, board_id, column_id, title, assignee, position)
select 'b2-' || n, 2, 'b2-c' || (1 + (n - 1) / 1000), 'Task #' || n,
       (array['ali', 'sara', 'omar'])[1 + n % 3], ((n - 1) % 1000) + 1
from generate_series(1, 5000) n
on conflict (id) do nothing;
