# Collaborative board

A board with columns and cards (like Trello) that several people can edit at the same time. Changes show up for everyone right away. It keeps working offline, survives a refresh, and merges when you reconnect. No sync library: plain WebSockets and our own rules.

## Run

```
docker compose up --build
```

| What | Where |
|---|---|
| Board | http://localhost:5175 |
| API / WebSocket | http://localhost:3003 |
| Postgres | localhost:5435 (app / app) |

There's no real login. Pick who you are from the dropdown in the top right:

| User | Role |
|---|---|
| `ali` | owner - can edit and change other people's roles |
| `sara` | editor |
| `omar` | viewer - read only |

There are two boards: "Product launch" (small, for playing around) and "Big board" (5,000 cards, for checking speed).

## What's in here

- `shared/` - code the browser and the server both run. `apply.js` holds the rules for every change, `client.js` is the sync client (offline queue, reconnect), and `undo.js` builds undos.
- `server/` - Express and WebSocket server. It checks roles, applies changes in order, saves them and sends them to everyone.
- `web/` - the board UI (React + Vite).

## Things to try

- Open two windows as `ali` and `sara`. Drag a card in one and it moves in the other. Open a card and the other person sees 👁 on it.
- Click "Go offline", make a bunch of changes, refresh the page, then "Go online". Nothing is lost.
- As `sara`, go offline and edit a card. As `ali`, delete that card. When Sara comes back online she's told her edit didn't save, and she can restore the card with one click.
- Ctrl/Cmd+Z undoes your own last change, never someone else's.
- As `ali`, make Sara a viewer from "Members" while she's online. Her editing controls disappear at once.

## Tests

Start the stack first. The tests use their own `board_test` database.

```
cd server && npm install && npm test
```

That includes the simulation: 3 clients make 1,200 random changes and undos, going offline and back now and then. At the end every client must match the server exactly. It prints its random seed, so a failure can be replayed:

```
SEED=123456 npm test
```

## Reset

```
docker compose down -v
```

Your browser also keeps offline changes in localStorage. If you reset the database, clear the site's storage too.

Why it's built this way is in [DESIGN.md](DESIGN.md).
