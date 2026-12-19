import { useEffect, useState } from 'react';
import { api, liveDashboard, ms, time } from './api.js';

export default function Dashboard() {
    const [endpoints, setEndpoints] = useState(null);
    const [live, setLive] = useState(false);
    const [message, setMessage] = useState(null);
    const [rotated, setRotated] = useState(null);

    // the server pushes fresh numbers whenever they change
    useEffect(() => liveDashboard(setEndpoints, setLive), []);

    async function act(fn, ok) {
        setMessage(null);
        try {
            const result = await fn();
            if (ok) setMessage({ ok: ok(result) });
        } catch (e) {
            setMessage({ error: e.message });
        }
    }

    const resume = (id) => act(() => api(`/endpoints/${id}/resume`, { method: 'POST' }), (r) => `Resumed, ${r.waiting} waiting events are going out in order.`);
    const replayDead = (id) => act(() => api('/deliveries/replay', { method: 'POST', body: { endpointId: id } }), (r) => `${r.replayed} dead letters put back in the queue.`);
    const rotate = (id) => act(async () => {
        const r = await api(`/endpoints/${id}/rotate-secret`, { method: 'POST', body: { windowMinutes: 60 } });
        setRotated(r);
    });
    const sendTest = () => act(
        () => api('/events', { method: 'POST', body: { type: 'test.ping', payload: { at: new Date().toISOString() } } }),
        (r) => `Test event published to ${r.deliveries} endpoint(s).`
    );

    if (!endpoints) return <p className="muted">Loading…</p>;

    return (
        <>
            <div className="row-between">
                <h2>Endpoints</h2>
                <div className="row">
                    <span className={`live ${live ? 'on' : ''}`}>{live ? 'Live' : 'Reconnecting…'}</span>
                    <button onClick={sendTest}>Send test event</button>
                </div>
            </div>
            {message?.ok && <div className="alert ok">{message.ok}</div>}
            {message?.error && <div className="alert error">{message.error}</div>}

            {rotated && (
                <div className="card rotated">
                    <strong>New signing secret for endpoint #{rotated.id}</strong>
                    <code>{rotated.secret}</code>
                    <p className="muted small">
                        Shown once. Until {time(rotated.old_secret_expires_at)} every webhook is signed with both the old and the new secret,
                        so the receiver keeps working whichever one it has. After that only the new one is used.
                    </p>
                    <button className="small" onClick={() => setRotated(null)}>Done</button>
                </div>
            )}

            <div className="grid">
                {endpoints.map((e) => (
                    <div key={e.id} className={`card endpoint ${e.state === 'PAUSED' ? 'paused' : ''}`}>
                        <div className="row-between">
                            <div className="mono">#{e.id} {e.url}</div>
                            <span className={`badge ${e.state === 'PAUSED' ? 'red' : 'green'}`}>{e.state === 'PAUSED' ? 'Circuit open (paused)' : 'Active'}</span>
                        </div>
                        <div className="muted small">types: {e.event_types.join(', ')}</div>
                        {e.warning && <div className="alert error">⚠ {e.warning}</div>}
                        {e.old_secret_expires_at && new Date(e.old_secret_expires_at) > new Date() && (
                            <div className="alert warn">Secret rotation in progress: old secret valid until {time(e.old_secret_expires_at)}</div>
                        )}
                        <div className="stats">
                            <Stat label="Success (1h)" value={e.success_rate == null ? '—' : `${e.success_rate}%`} />
                            <Stat label="p50" value={ms(e.p50_ms)} />
                            <Stat label="p95" value={ms(e.p95_ms)} />
                            <Stat label="Queue" value={e.queue_depth} />
                            <Stat label="Dead" value={e.dead} tone={e.dead ? 'red' : ''} />
                            <Stat label="Fails in a row" value={e.failures} />
                        </div>
                        <div className="row">
                            {e.state === 'PAUSED' && <button className="primary small" onClick={() => resume(e.id)}>Resume</button>}
                            {e.dead > 0 && <button className="small" onClick={() => replayDead(e.id)}>Replay {e.dead} dead</button>}
                            <button className="small" onClick={() => rotate(e.id)}>Rotate secret</button>
                        </div>
                    </div>
                ))}
            </div>
        </>
    );
}

function Stat({ label, value, tone = '' }) {
    return (
        <div className={`stat ${tone}`}>
            <div className="muted small">{label}</div>
            <div className="stat-value">{value}</div>
        </div>
    );
}
