import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createClient } from '../../shared/client.js';
import { visibleColumns, visibleCards } from '../../shared/apply.js';

const userId = new URLSearchParams(location.search).get('user') || 'ali';
const scheme = location.protocol === 'https:' ? 'wss' : 'ws';

function App() {
    const [client, setClient] = useState(null);
    const [, redraw] = useState(0);

    useEffect(() => {
        const c = createClient({
            url: `${scheme}://${location.host}/ws`,
            boardId: 1,
            userId,
            storage: localStorage,
            onChange: () => redraw((n) => n + 1),
        });
        setClient(c);
        const onKey = (e) => {
            const typing = ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName);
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

    if (!client?.state.view) return <p>Loading…</p>;
    const { view, online, wantOnline, pending, rejected, role } = client.state;

    const addCard = () => {
        const n = Math.floor(Math.random() * 1000);
        const error = client.change({ type: 'addCard', cardId: crypto.randomUUID(), columnId: 'b1-todo', title: `Card ${n}`, position: Date.now() });
        if (error) alert(error);
    };

    return (
        <div style={{ fontFamily: 'sans-serif', padding: 24 }}>
            <h1>{view.title}</h1>
            <p>
                {userId} ({role}) · {online ? 'online' : 'offline'} · change #{view.seq} · {pending.length} waiting to sync
            </p>
            <button onClick={addCard}>Add a card</button>{' '}
            <button onClick={() => client.setOnline(!wantOnline)}>{wantOnline ? 'Go offline' : 'Go online'}</button>
            {rejected.map((r) => (
                <p key={r.op.id} style={{ color: 'crimson' }}>Not saved: {r.op.type} ({r.error})</p>
            ))}
            <div style={{ display: 'flex', gap: 24 }}>
                {visibleColumns(view).map((col) => (
                    <div key={col.id}>
                        <h3>{col.title}</h3>
                        {visibleCards(view, col.id).map((card) => <p key={card.id}>{card.title}</p>)}
                    </div>
                ))}
            </div>
        </div>
    );
}

createRoot(document.getElementById('root')).render(<App />);
