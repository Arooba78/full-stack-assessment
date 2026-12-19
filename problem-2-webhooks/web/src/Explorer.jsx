import { useEffect, useState } from 'react';
import { api, ms, time } from './api.js';

const TONE = { SUCCEEDED: 'green', PENDING: 'amber', DEAD: 'red' };

export default function Explorer() {
    const [filters, setFilters] = useState({ type: '', status: '', endpointId: '', from: '', to: '' });
    const [rows, setRows] = useState([]);
    const [endpoints, setEndpoints] = useState([]);
    const [more, setMore] = useState(false);
    const [selected, setSelected] = useState(null);

    useEffect(() => { api('/endpoints').then(setEndpoints); }, []);

    // load the first page, or the next one (before = the last id we have)
    async function load(before) {
        // date pickers give local time, the server wants a real moment in time
        const iso = (v) => (v ? new Date(v).toISOString() : '');
        const params = { ...filters, from: iso(filters.from), to: iso(filters.to), before: before ?? '', limit: 50 };
        const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== ''));
        const page = await api(`/deliveries?${query}`);
        setRows(before ? (r) => [...r, ...page] : page);
        setMore(page.length === 50);
    }
    useEffect(() => { load(); }, [filters]);

    const set = (name) => (e) => setFilters({ ...filters, [name]: e.target.value });

    return (
        <>
            <h2>Event explorer</h2>
            <div className="card filters">
                <input placeholder="event type, e.g. order.paid" value={filters.type} onChange={set('type')} />
                <select value={filters.status} onChange={set('status')}>
                    <option value="">any status</option>
                    <option>PENDING</option>
                    <option>SUCCEEDED</option>
                    <option>DEAD</option>
                </select>
                <select value={filters.endpointId} onChange={set('endpointId')}>
                    <option value="">any endpoint</option>
                    {endpoints.map((e) => <option key={e.id} value={e.id}>#{e.id} {e.url}</option>)}
                </select>
                <label className="small muted">from <input type="datetime-local" value={filters.from} onChange={set('from')} /></label>
                <label className="small muted">to <input type="datetime-local" value={filters.to} onChange={set('to')} /></label>
            </div>

            <div className="split">
                <div className="card table-card">
                    <DeliveryTable rows={rows} selected={selected} onSelect={setSelected} />
                    {rows.length === 0 && <p className="muted">Nothing matches.</p>}
                    {more && <button className="small" onClick={() => load(rows.at(-1).id)}>Load more</button>}
                </div>
                <div className="card detail-card">
                    {selected ? <Detail id={selected} /> : <p className="muted">Click a row to see every attempt.</p>}
                </div>
            </div>
        </>
    );
}

export function DeliveryTable({ rows, selected, onSelect, checked, onCheck }) {
    return (
        <table>
            <thead>
                <tr>
                    {onCheck && <th />}
                    <th>#</th><th>Type</th><th>Key</th><th>Endpoint</th><th>Status</th><th>Tries</th><th>Last</th><th>Published</th>
                </tr>
            </thead>
            <tbody>
                {rows.map((d) => (
                    <tr key={d.id} className={selected === d.id ? 'selected' : ''} onClick={() => onSelect(d.id)}>
                        {onCheck && (
                            <td onClick={(e) => e.stopPropagation()}>
                                <input type="checkbox" checked={checked.has(d.id)} onChange={() => onCheck(d.id)} />
                            </td>
                        )}
                        <td>{d.id}</td>
                        <td>{d.type}</td>
                        <td className="mono">{d.ordering_key ?? '—'}</td>
                        <td>#{d.endpoint_id}</td>
                        <td><span className={`badge ${TONE[d.status]}`}>{d.status}</span></td>
                        <td>{d.attempts}</td>
                        <td>{d.last_status ?? (d.last_error ? 'error' : '—')}</td>
                        <td>{time(d.created_at)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

// one delivery: the event, then every try with headers, bodies, status and timing
export function Detail({ id }) {
    const [d, setD] = useState(null);
    useEffect(() => { api(`/deliveries/${id}`).then(setD); }, [id]);
    if (!d) return <p className="muted">Loading…</p>;

    return (
        <>
            <h3>Delivery #{d.id} <span className={`badge ${TONE[d.status]}`}>{d.status}</span></h3>
            <div className="muted small">event {d.event_id} · {d.type} · to {d.url}</div>
            <pre>{JSON.stringify(d.payload, null, 2)}</pre>
            <h3>Attempts ({d.attempts.length})</h3>
            {d.attempts.length === 0 && <p className="muted">Not tried yet.</p>}
            <ol className="attempts">
                {d.attempts.map((a, i) => (
                    <li key={a.id}>
                        <div className="row-between">
                            <strong>Try {i + 1}: {a.status_code ?? 'no answer'}</strong>
                            <span className="muted small">{time(a.started_at)} · {ms(a.duration_ms)}</span>
                        </div>
                        {a.error && <div className="alert error">{a.error}</div>}
                        <details>
                            <summary>request headers</summary>
                            <pre>{JSON.stringify(a.request_headers, null, 2)}</pre>
                        </details>
                        <details>
                            <summary>request body</summary>
                            <pre>{a.request_body}</pre>
                        </details>
                        <details>
                            <summary>response body</summary>
                            <pre>{a.response_body ?? '—'}</pre>
                        </details>
                    </li>
                ))}
            </ol>
        </>
    );
}
