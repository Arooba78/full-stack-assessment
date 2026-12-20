# Collaborative board - design

## Architecture

```
  browser A                       browser B (maybe offline)
  ┌───────────────────────┐       ┌───────────────────────┐
  │ React UI              │       │ React UI              │
  │ shared/client.js      │       │ shared/client.js      │
  │  confirmed board      │       │  confirmed board      │
  │  + pending changes    │       │  + pending changes    │
  │  (saved in localStorage)      │  (saved in localStorage)
  └──────────┬────────────┘       └──────────┬────────────┘
             │ WebSocket: {op}                │
             v                                v
        ┌──────────────────────────────────────────┐
        │ server (sync.js), one queue per board    │
        │ 1. role check (from the db, every op)    │
        │ 2. already seen this op id? -> duplicate │
        │ 3. shared/apply.js rules -> ok / reject  │
        │ 4. give it the next number (seq)         │
        │ 5. save in one transaction               │
        │ 6. send "applied #seq" to everyone       │
        └──────────────────┬───────────────────────┘
                           v
                       Postgres
```

**The server is the referee.** Clients never merge with each other. They send changes (ops) to the server, and the server puts all ops for a board into one order, giving each a number. Every client then applies the same ops in the same order, using the same code (`shared/apply.js` runs in the browser and on the server). Same start, same ops, same order, same rules: same board everywhere. That's why it converges.

## Data model

- **boards** - title and `seq`, the number of the last applied op.
- **board_members** - (board, user, role): owner, editor or viewer.
- **columns** - id, title, position, `deleted`.
- **cards** - id, column, title, description (markdown), assignee, due date, position, `deleted`.
- **ops** - every applied change: `(board_id, seq)` primary key, a unique `op_id`, user, type and the full op as JSON. This is the activity history, and it's what makes duplicates detectable.

Ids are made by the browser (UUIDs), so a card created offline already has its final id.

## The client: confirmed + pending

Each browser keeps two things:

- **confirmed** - the board as the server last said it was.
- **pending** - my ops the server hasn't confirmed yet.

What you see = confirmed + pending replayed on top. On every message from the server, it's rebuilt:

| Server says | Client does |
|---|---|
| `snapshot` (on connect) | replace confirmed, resend all pending |
| `applied #n` | apply to confirmed. If it's mine, drop it from pending. |
| `rejected` | drop it from pending, show it to the user ("Not saved: ... card was deleted") |
| `duplicate` | the server already had it, so drop it from pending |

Pending, undo history and role are saved to localStorage on every change. The confirmed board is saved when it arrives and when going offline, and otherwise at most every 500 ms (on the 5,000-card board it's about 700 KB). So refreshing while offline keeps everything. If a numbered op ever arrives out of order, or the client's rules disagree with the server, the client throws its copy away and reconnects for a fresh snapshot. It shouldn't happen, but if it does, it heals itself.

## The conflict cases

| Case | What happens |
|---|---|
| **Two people move the same card to different columns** | Both moves are applied in the server's order. The later one wins and the card ends up in one place everywhere. It can never be in two columns, because a card has exactly one `columnId`. |
| **Two people insert a card at the same spot** | Positions are numbers. Both pick the gap between the same neighbours, so both get e.g. 1.5. The order is sorted by (position, id), and ids are unique, so both cards stay, with the same order on every screen. No duplicates and nothing lost. |
| **A deletes a card while B, offline, edits it** | **Delete wins.** Cards are never really removed; `deleted = true` is a tombstone. B's edit arrives later, the rules see a deleted card and reject it, and B gets "Not saved: card was deleted" plus a one-click "Restore card and re-apply". B's text isn't silently lost, but it doesn't bring the card back on its own either. |
| **Two people edit different fields of one card** | `updateCard` sends only the changed fields, so both survive. |
| **Two people edit the same field** | The one the server applies later wins. That's deterministic: everyone sees the same result. The other person's value is in the card's history. |

## Permissions

The role is read from the database **on every op**, not once at connect. A viewer's op is rejected with "viewers cannot edit". The browser also hides the editing controls, but the server check is the one that counts.

**Downgrade with pending offline edits.** Say Sara is an editor, goes offline, makes 2 edits, and while she's away the owner makes her a viewer. When she reconnects, her pending edits are sent and **rejected one by one** ("viewers cannot edit"). They show up in her "Not saved" list, so she can copy her text somewhere, but nothing is applied. If she's online when it happens, the server pushes her new role straight away and the UI turns read-only. Only the owner can change roles, and never their own.

## Undo

Each of my changes stores a picture of the card or column **before** and **after** it (`shared/undo.js`). Ctrl/Cmd+Z builds the opposite change against the **current** board, but only if the thing still looks the way my change left it:

- **Field edits are checked field by field.** If Sara has since changed the title, my undo skips the title and still reverts the assignee I changed.
- **A move is undone** only if nobody moved that card again since.
- **"Add card" is undone by deleting it**, but not if someone has edited it since. "Delete" is undone by restoring.
- **If nothing can be undone**, you get "could not undo: someone else changed it since".

The undo is itself a normal op, so it syncs and works offline. Other people's changes never go on my undo stack, so Ctrl+Z can't revert their work.

## Presence

The server keeps each connection's user and the card it's looking at (in memory only). When someone connects, disconnects or opens a card, everyone gets the new list. It's sent separately from ops, isn't saved, and doesn't take a seq number.

## Key decisions

**A central sequencer, not a CRDT.** We already have a server and need it for permissions anyway. Putting everything in one order makes every conflict rule a few lines of normal code ("delete wins", "later move wins"). A CRDT would let clients merge peer to peer, but it's much harder to reason about, and it still needs a server to enforce roles. OT is for text editing inside one field, which we don't need: a description edit replaces the whole field.

**Float positions, not array indexes.** Moving a card changes one number on one card, instead of renumbering a whole column. That's important when offline moves meet.

**Tombstones, not real deletes.** "Delete wins" needs to remember the card was deleted, and it makes restore and undo possible.

**The server skips work for a closed connection.** If a socket closes before its queued ops run, they're skipped. The browser still has them in pending and resends them on reconnect, so nothing is lost. Without this, a client that kept dropping and reconnecting stacked up copies of the same ops in the server's queue (the simulation found this).

**A server error closes the connection instead of rejecting.** A database hiccup shouldn't make the browser throw the change away. It reconnects a second later and resends.

## Proof: the simulation

`server/tests/simulation.test.js`: 3 clients running the real `client.js` against the real server make 1,200 random ops (add, move, edit any field, delete, restore, column changes, about 5% undos), with random pauses. Each one goes offline and back about 15 times. At the end it checks:
1. Every client's board equals the board saved in Postgres.
2. applied + rejected = changes made, so nothing vanished silently.

The seed is printed, and `SEED=n npm test` replays a run. It found two real bugs during development:
- A socket stuck in CLOSING that stopped reconnects.
- Ghost entries in presence.

## Speed (5,000 cards)

The board loads in about **300–400 ms** from page start (snapshot about 700 KB, render about 5,000 cards). One load once took 8 s and I couldn't reproduce it. Cards are memoised, so a change re-renders only the card it touched. `content-visibility: auto` lets the browser skip off-screen cards. A drag and drop shows up in about 120 ms on that board.

## Known limitations

- **One server process.** The ordering lives in that process's memory (one queue per board). Two servers would each number ops on their own. To scale out, take a per-board lock (for example `pg_advisory_xact_lock(board_id)` and read `seq` inside the transaction) or route each board to one server.
- **Float positions run out of precision** after about 50 inserts in the exact same gap. The fix is fractional indexing with string keys, or renumbering a column when gaps get tiny.
- **The snapshot is the whole board** on every connect. A client could instead ask for "ops since seq n" from the ops table.
- **Same-field edits are last-writer-wins**, with no merging inside a description.
- **There's no real login.** You say who you are in the URL or header.
- **Offline means "can't reach the server".** If the whole laptop is offline, a refresh can't load the page itself; that would need a service worker.
- **The undo stack is per browser**, capped at 100, and there's no redo.
- **The stretch goals** (labels with set semantics, WIP limits) are not done.

## With another week

- A per-board advisory lock, so several server instances can run.
- Fractional-index string positions.
- Reconnect with "ops since seq n" instead of a full snapshot, and paging or virtualising very long columns.
- Labels: add-wins set semantics using (label, op id) pairs. Adding is more common than removing, and losing a label someone just added feels worse.
- WIP limits, checked by the server when an op is applied. An offline move that would break the limit gets rejected and shown like any other rejection.
- A service worker, so the app itself loads offline.
