// a random id per browser, kept in localStorage (there's no login, see DESIGN.md)
export const userId = (localStorage.userId ??= crypto.randomUUID());

// a click that never got a real answer keeps its key, so clicking again is a retry, not a new order
const unanswered = new Map();

export async function api(path, { method = "GET", body } = {}) {
    const request = `${method} ${path} ${JSON.stringify(body ?? null)}`;
    const key = unanswered.get(request) ?? crypto.randomUUID();

    // up to 3 tries with the same key: the server makes sure it happens only once
    for (let attempt = 1; ; attempt++) {
        try {
            const res = await fetch(`/api${path}`, {
                method,
                headers: { "content-type": "application/json", "x-user-id": userId, "idempotency-key": key },
                body: body && JSON.stringify(body),
            });
            const data = await res.json();
            if (!res.ok) {
                const err = new Error(data.error);
                err.status = res.status;
                throw err;
            }
            unanswered.delete(request);
            return data;
        } catch (err) {
            // a 4xx is a real answer ("sold out"), don't retry it
            if (err.status && err.status < 500) {
                unanswered.delete(request);
                throw err;
            }
            if (attempt === 3) {
                unanswered.set(request, key);
                throw new Error("Couldn't reach the server, please try again.");
            }
            await new Promise((r) => setTimeout(r, 300 * attempt));
        }
    }
}

// an EventSource that reconnects if it goes quiet (the server pings every 15s)
export function liveStream(url, handlers, onStatus) {
    let source;
    let lastSeen = Date.now();
    const connect = () => {
        source?.close();
        source = new EventSource(url);
        source.onopen = () => { lastSeen = Date.now(); onStatus(true); };
        source.onerror = () => onStatus(false);
        for (const [event, fn] of Object.entries({ ping: () => {}, ...handlers })) {
            source.addEventListener(event, (e) => {
                lastSeen = Date.now();
                onStatus(true);
                fn(JSON.parse(e.data));
            });
        }
    };
    connect();
    const watchdog = setInterval(() => {
        if (Date.now() - lastSeen > 35000) {
            onStatus(false);
            connect();
        }
    }, 5000);
    return () => { clearInterval(watchdog); source.close(); };
}

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;
