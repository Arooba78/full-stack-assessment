import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '../../shared/client.js';
import { api, ago, describe, userId } from './api.js';
import { Board } from './Board.jsx';
import { CardEditor } from './CardEditor.jsx';
import './styles.css';

const USERS = ['ali', 'sara', 'omar'];
const params = new URLSearchParams(location.search);
const boardId = Number(params.get('board') || 1);
const scheme = location.protocol === 'https:' ? 'wss' : 'ws';

function go(changes) {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(changes)) next.set(k, v);
    location.search = next.toString();
}

function useClient() {
    const [client, setClient] = useState(null);
    const [, redraw] = useState(0);
    useEffect(() => {
        let timed = false;
        const c = createClient({
            url: `${scheme}://${location.host}/ws`,
            boardId,
            userId,
            storage: localStorage,
            onChange: (state) => {
                if (!timed && state.online) {
                    timed = true;
                    requestAnimationFrame(() => console.log(`board ready ${Math.round(performance.now())} ms after the page started loading`));
                }
                redraw((n) => n + 1);
            },
        });
        setClient(c);
        const onKey = (e) => {
            const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey && !typing) {
                e.preventDefault();
                const error = c.undo();
                if (error) alert(error);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('keydown', onKey);
            c.setOnline(false);
        };
    }, []);
    return client;
}

function History({ view }) {
    const [items, setItems] = useState([]);
    useEffect(() => {
        api(`/boards/${boardId}/history`).then(setItems, () => {});
    }, [view.seq]);
    return (
        <ul className="history">
            {items.map((h) => (
                <li key={h.seq}>
                    <b>{h.userId}</b> {describe(h, view)} <span className="muted">{ago(h.at)}</span>
                </li>
            ))}
            {items.length === 0 && <li className="muted">No changes yet</li>}
        </ul>
    );
}

function Members({ members, isOwner, reload }) {
    const setRole = async (member, role) => {
        try {
            await api(`/boards/${boardId}/members/${member}`, { method: 'PUT', body: JSON.stringify({ role }) });
            reload();
        } catch (err) {
            alert(err.message);
        }
    };
    return (
        <ul className="members">
            {members.map((m) => (
                <li key={m.userId}>
                    <span>{m.userId}</span>
                    {isOwner && m.userId !== userId ? (
                        <select value={m.role} onChange={(e) => setRole(m.userId, e.target.value)}>
                            <option>owner</option>
                            <option>editor</option>
                            <option>viewer</option>
                        </select>
                    ) : (
                        <span className="muted">{m.role}</span>
                    )}
                </li>
            ))}
        </ul>
    );
}

function App() {
    const client = useClient();
    const [boards, setBoards] = useState([]);
    const [members, setMembers] = useState([]);
    const [openCard, setOpenCard] = useState(null);
    const [panel, setPanel] = useState(null);
    const onOpen = useCallback((id) => setOpenCard(id), []);

    const loadMembers = () => api(`/boards/${boardId}/members`).then(setMembers, () => {});
    useEffect(() => {
        api('/boards').then(setBoards, () => {});
        loadMembers();
    }, []);

    const state = client?.state;
    useEffect(() => {
        if (state?.role) loadMembers();
    }, [state?.role]);
    const presence = state?.presence ?? [];
    const viewersOf = useMemo(() => {
        const map = {};
        for (const p of presence) {
            if (p.cardId && p.userId !== userId) map[p.cardId] = map[p.cardId] ? `${map[p.cardId]}, ${p.userId}` : p.userId;
        }
        return map;
    }, [presence]);

    if (state?.error) return <p className="center">{state.error}</p>;
    if (!state?.view) return <p className="center">Loading board…</p>;

    const { view, online, wantOnline, pending, rejected, role } = state;
    const canEdit = role === 'owner' || role === 'editor';
    const onlineUsers = [...new Set(presence.map((p) => p.userId))];

    const retry = (r) => {
        client.dismiss(r.op.id);
        const { id, ...op } = r.op;
        if (r.error === 'card was deleted') client.change({ type: 'restoreCard', cardId: op.cardId });
        const error = client.change(op);
        if (error) alert(error);
    };

    return (
        <div className="app">
            <header className="top">
                <select value={boardId} onChange={(e) => go({ board: e.target.value })}>
                    {boards.map((b) => (
                        <option key={b.id} value={b.id}>{b.title}</option>
                    ))}
                </select>
                <span className={`status ${online ? 'on' : 'off'}`}>
                    {online ? 'online' : wantOnline ? 'reconnecting…' : 'offline'}
                    {pending.length > 0 && ` · ${pending.length} waiting to sync`}
                </span>
                <button onClick={() => client.setOnline(!wantOnline)}>{wantOnline ? 'Go offline' : 'Go online'}</button>
                <button
                    onClick={() => {
                        const error = client.undo();
                        if (error) alert(error);
                    }}
                    title="Ctrl/Cmd+Z"
                    disabled={!canEdit}
                >
                    Undo
                </button>
                <span className="spacer" />
                <span className="people">
                    {onlineUsers.map((u) => (
                        <span key={u} className={`avatar ${u === userId ? 'me' : ''}`} title={`${u} is online`}>{u[0].toUpperCase()}</span>
                    ))}
                </span>
                <button onClick={() => setPanel(panel === 'history' ? null : 'history')}>History</button>
                <button onClick={() => setPanel(panel === 'members' ? null : 'members')}>Members</button>
                <select value={userId} onChange={(e) => go({ user: e.target.value })} title="who you are (demo)">
                    {USERS.map((u) => (
                        <option key={u}>{u}</option>
                    ))}
                </select>
                <span className="role">{role}</span>
            </header>

            {rejected.map((r) => (
                <div key={r.op.id} className="rejected">
                    Not saved: {r.op.type} — {r.error}
                    {canEdit && r.error === 'card was deleted' && <button onClick={() => retry(r)}>Restore card and re-apply</button>}
                    <button onClick={() => client.dismiss(r.op.id)}>Dismiss</button>
                </div>
            ))}

            <main className="main">
                <Board client={client} view={view} canEdit={canEdit} viewersOf={viewersOf} onOpen={onOpen} />
                {panel && (
                    <aside className="panel">
                        <h3>{panel === 'history' ? 'Board activity' : 'Members'}</h3>
                        {panel === 'history' ? <History view={view} /> : <Members members={members} isOwner={role === 'owner'} reload={loadMembers} />}
                    </aside>
                )}
            </main>

            {openCard && view.cards[openCard] && (
                <CardEditor
                    client={client}
                    view={view}
                    cardId={openCard}
                    canEdit={canEdit}
                    members={members}
                    others={presence.filter((p) => p.cardId === openCard && p.userId !== userId).map((p) => p.userId)}
                    onClose={() => setOpenCard(null)}
                />
            )}
        </div>
    );
}

createRoot(document.getElementById('root')).render(<App />);
