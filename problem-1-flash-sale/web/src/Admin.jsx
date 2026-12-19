import { useEffect, useRef, useState } from "react";
import { liveStream } from "./api.js";

const TONES = {
    HELD: "blue", PAYMENT_PENDING: "amber", CONFIRMED: "green", FAILED: "red",
    EXPIRED: "grey", RELEASED: "grey", REFUNDED: "purple",
};

const get = (path) => fetch(`/api${path}`).then((r) => r.json());
const time = (t) => new Date(t).toLocaleTimeString();

export default function Admin() {
    const [data, setData] = useState(null);
    const [live, setLive] = useState(false);
    const [selected, setSelected] = useState(null);
    const [audit, setAudit] = useState([]);
    const selectedRef = useRef(null);
    selectedRef.current = selected;

    useEffect(() => {
        // the server says "changed" whenever stock or a reservation changes,
        // we wait a moment (many changes come together) and reload
        let timer;
        const reload = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                get("/admin/overview").then(setData);
                if (selectedRef.current) get(`/admin/reservations/${selectedRef.current}/audit`).then(setAudit);
            }, 200);
        };
        const stop = liveStream("/api/admin/stream", { changed: reload }, setLive);
        return () => { stop(); clearTimeout(timer); };
    }, []);

    function open(id) {
        setSelected(id);
        get(`/admin/reservations/${id}/audit`).then(setAudit);
    }

    if (!data) return <div className="page"><p className="muted">Loading...</p></div>;
    const p = data.products[0];

    return (
        <div className="page wide">
            <header className="topbar">
                <div className="brand">Flash<span>Sale</span> <small>admin</small></div>
                <div className="topbar-right">
                    <span className={`live ${live ? "on" : ""}`}>{live ? "Live" : "Reconnecting..."}</span>
                    <a href="/" className="link">Shop</a>
                </div>
            </header>

            {p && (
                <section className="tiles">
                    <Tile label="Available" value={p.available} tone="green" />
                    <Tile label="Held" value={p.held} tone="blue" />
                    <Tile label="Sold" value={p.sold} tone="purple" />
                    <Tile label="Total" value={p.total} note={`${p.name}`} />
                </section>
            )}

            <section className="chips">
                {data.counts.map((c) => (
                    <span key={c.state} className={`badge ${TONES[c.state]}`}>{c.state} · {c.count}</span>
                ))}
            </section>

            <div className="admin-grid">
                <section className="card table-card">
                    <h2>Latest reservations</h2>
                    <table>
                        <thead>
                            <tr><th>#</th><th>User</th><th>Qty</th><th>State</th><th>Expires</th><th>Created</th></tr>
                        </thead>
                        <tbody>
                            {data.reservations.map((r) => (
                                <tr key={r.id} className={selected === r.id ? "selected" : ""} onClick={() => open(r.id)}>
                                    <td>{r.id}</td>
                                    <td className="mono">{r.user_id.slice(0, 12)}</td>
                                    <td>{r.quantity}</td>
                                    <td><span className={`badge ${TONES[r.state]}`}>{r.state}</span></td>
                                    <td>{time(r.expires_at)}</td>
                                    <td>{time(r.created_at)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    {data.reservations.length === 0 && <p className="muted">No reservations yet.</p>}
                </section>

                <section className="card timeline-card">
                    <h2>{selected ? `Reservation #${selected}` : "Audit log"}</h2>
                    {!selected && <p className="muted">Click a reservation to see its history.</p>}
                    <ol className="timeline">
                        {audit.map((a) => (
                            <li key={a.id}>
                                <div className="timeline-state">
                                    {a.from_state && <><span className={`badge ${TONES[a.from_state]}`}>{a.from_state}</span> → </>}
                                    <span className={`badge ${TONES[a.to_state]}`}>{a.to_state}</span>
                                </div>
                                <div>{a.reason}</div>
                                <div className="muted small">{time(a.created_at)}</div>
                            </li>
                        ))}
                    </ol>
                </section>
            </div>
        </div>
    );
}

function Tile({ label, value, tone = "", note }) {
    return (
        <div className={`card tile ${tone}`}>
            <div className="muted small">{label}</div>
            <div className="tile-value">{value}</div>
            {note && <div className="muted small">{note}</div>}
        </div>
    );
}
