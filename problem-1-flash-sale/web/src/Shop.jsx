import { useEffect, useState } from "react";
import { api, liveStream, money, userId } from "./api.js";

const PRODUCT_ID = 1;

// how each state looks to the shopper
const STATES = {
    HELD: { label: "Reserved", tone: "blue" },
    PAYMENT_PENDING: { label: "Payment pending", tone: "amber" },
    CONFIRMED: { label: "Paid", tone: "green" },
    FAILED: { label: "Payment failed", tone: "red" },
    EXPIRED: { label: "Expired", tone: "grey" },
    RELEASED: { label: "Cancelled", tone: "grey" },
    REFUNDED: { label: "Refunded", tone: "purple" },
};

const NOTES = {
    FAILED: "The payment didn't go through, the units went back into stock.",
    EXPIRED: "The 10-minute hold ran out, the units went back into stock.",
    REFUNDED: "Your payment arrived after the hold ended, so it will be refunded.",
    CONFIRMED: "All done, it's yours.",
};

export default function Shop() {
    const [product, setProduct] = useState(null);
    const [stock, setStock] = useState(null);
    const [live, setLive] = useState(false);
    const [mine, setMine] = useState([]);
    const [quantity, setQuantity] = useState(1);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState(null);
    const [now, setNow] = useState(Date.now());

    const loadMine = () => api("/reservations").then(setMine).catch(() => {});

    useEffect(() => {
        api(`/products/${PRODUCT_ID}`).then(setProduct).catch((e) => setMessage({ error: e.message }));
        // after a refresh mid-checkout, this brings back the hold and its state
        loadMine();
        // live stock: the server pushes new numbers, no polling.
        // any stock change may also be one of my holds changing, so reload my list too
        const stop = liveStream(`/api/products/${PRODUCT_ID}/stream`, {
            stock: (s) => { setStock(s); loadMine(); },
        }, setLive);
        const clock = setInterval(() => setNow(Date.now()), 1000);
        return () => { stop(); clearInterval(clock); };
    }, []);

    // run an action, show its error if any, then refresh my list
    async function act(fn, success) {
        setBusy(true);
        setMessage(null);
        try {
            await fn();
            if (success) setMessage({ ok: success });
        } catch (e) {
            setMessage({ error: e.message });
        } finally {
            setBusy(false);
            loadMine();
        }
    }

    const reserve = () => act(() => api("/reservations", { method: "POST", body: { productId: PRODUCT_ID, quantity } }), "Reserved! You have 10 minutes to pay.");
    const pay = (id) => act(() => api(`/reservations/${id}/checkout`, { method: "POST" }));
    const cancel = (id) => act(() => api(`/reservations/${id}/cancel`, { method: "POST" }));

    if (!product) {
        return <div className="page"><p className="muted">{message?.error || "Loading..."}</p></div>;
    }

    const s = stock || product;
    const soldOut = s.available === 0;
    const leftPct = Math.round((s.available / product.total) * 100);

    return (
        <div className="page">
            <header className="topbar">
                <div className="brand">Flash<span>Sale</span></div>
                <a href="/admin" className="link">Admin</a>
            </header>

            <section className="product card">
                <div className="product-image">
                    <img src="/hoodie.jpg" alt={product.name} />
                    <span className="tag">Limited drop</span>
                </div>
                <div className="product-info">
                    <h1>{product.name}</h1>
                    <div className="price">{money(product.price)}</div>

                    <div className="stock">
                        <div className="stock-row">
                            <strong className={soldOut ? "sold-out" : ""}>
                                {soldOut ? "Sold out" : `${s.available} left`}
                            </strong>
                            <span className={`live ${live ? "on" : ""}`}>{live ? "Live" : "Reconnecting..."}</span>
                        </div>
                        <div className="bar"><div style={{ width: `${leftPct}%` }} /></div>
                        <div className="muted small">{s.held} on hold · {s.sold} sold · {product.total} total</div>
                    </div>

                    <div className="buy">
                        <div className="qty">
                            {[1, 2].map((n) => (
                                <button key={n} className={quantity === n ? "active" : ""} onClick={() => setQuantity(n)}>{n}</button>
                            ))}
                        </div>
                        <button className="primary" disabled={busy || soldOut} onClick={reserve}>
                            {soldOut ? "Sold out" : busy ? "Please wait..." : "Reserve"}
                        </button>
                    </div>
                    <p className="muted small">Max 2 per person. A reservation holds your units for 10 minutes.</p>
                    {message?.error && <div className="alert error">{message.error}</div>}
                    {message?.ok && <div className="alert ok">{message.ok}</div>}
                </div>
            </section>

            <section>
                <h2>My reservations</h2>
                {mine.length === 0 && <p className="muted">Nothing yet. Reserve above to get started.</p>}
                <div className="list">
                    {mine.map((r) => (
                        <Reservation key={r.id} r={r} now={now} busy={busy} price={product.price} onPay={pay} onCancel={cancel} />
                    ))}
                </div>
            </section>
            <footer className="muted small">Your shopper id: {userId.slice(0, 8)}</footer>
        </div>
    );
}

function Reservation({ r, now, busy, price, onPay, onCancel }) {
    const state = STATES[r.state];
    const active = r.state === "HELD" || r.state === "PAYMENT_PENDING";
    const secondsLeft = Math.max(0, Math.floor((new Date(r.expires_at) - now) / 1000));
    const clock = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

    return (
        <div className="card reservation">
            <div>
                <div className="reservation-title">
                    #{r.id} · {r.quantity} × {money(price)} = <strong>{money(price * r.quantity)}</strong>
                </div>
                <div className="muted small">{NOTES[r.state] || (active && "Pay before the timer runs out.")}</div>
            </div>
            <div className="reservation-side">
                {active && <span className={`countdown ${secondsLeft < 60 ? "urgent" : ""}`}>{clock}</span>}
                <span className={`badge ${state.tone}`}>
                    {r.state === "PAYMENT_PENDING" && <span className="spinner" />}
                    {state.label}
                </span>
                {r.state === "HELD" && (
                    <>
                        <button className="primary small" disabled={busy} onClick={() => onPay(r.id)}>Pay now</button>
                        <button className="ghost small" disabled={busy} onClick={() => onCancel(r.id)}>Cancel</button>
                    </>
                )}
                {r.state === "PAYMENT_PENDING" && (
                    <button className="ghost small" disabled={busy} onClick={() => onPay(r.id)}>Retry payment</button>
                )}
            </div>
        </div>
    );
}

