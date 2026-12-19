import { useEffect, useState } from 'react';
import { api } from './api.js';
import { DeliveryTable, Detail } from './Explorer.jsx';

// events that used all 8 tries (or got a 4xx). replay one, some, or all of an endpoint's
export default function DeadLetters() {
    const [rows, setRows] = useState([]);
    const [checked, setChecked] = useState(new Set());
    const [selected, setSelected] = useState(null);
    const [message, setMessage] = useState(null);

    const load = () => api('/deliveries?status=DEAD&limit=200').then((r) => { setRows(r); setChecked(new Set()); });
    useEffect(() => { load(); }, []);

    const toggle = (id) => {
        const next = new Set(checked);
        next.has(id) ? next.delete(id) : next.add(id);
        setChecked(next);
    };

    async function replay(body) {
        const r = await api('/deliveries/replay', { method: 'POST', body });
        setMessage(`${r.replayed} put back in the queue with 8 fresh tries.`);
        load();
    }

    const endpointIds = [...new Set(rows.map((r) => r.endpoint_id))];

    return (
        <>
            <div className="row-between">
                <h2>Dead letters ({rows.length})</h2>
                <div className="row">
                    <button className="primary small" disabled={checked.size === 0} onClick={() => replay({ ids: [...checked] })}>
                        Replay selected ({checked.size})
                    </button>
                    {endpointIds.map((id) => (
                        <button key={id} className="small" onClick={() => replay({ endpointId: id })}>Replay all for #{id}</button>
                    ))}
                    <button className="small" onClick={load}>Refresh</button>
                </div>
            </div>
            {message && <div className="alert ok">{message}</div>}
            <div className="split">
                <div className="card table-card">
                    <DeliveryTable rows={rows} selected={selected} onSelect={setSelected} checked={checked} onCheck={toggle} />
                    {rows.length === 0 && <p className="muted">No dead letters. Everything was delivered.</p>}
                </div>
                <div className="card detail-card">
                    {selected ? <Detail id={selected} /> : <p className="muted">Click a row to see why it failed.</p>}
                </div>
            </div>
        </>
    );
}
