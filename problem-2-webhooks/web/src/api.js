// the tenant's api key lives in localStorage (demo keys: key_bookshop, key_cafe, key_megastore)
export const getKey = () => localStorage.apiKey || '';
export const setKey = (key) => (localStorage.apiKey = key);

export async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(`/api${path}`, {
        method,
        headers: { 'content-type': 'application/json', 'x-api-key': getKey() },
        body: body && JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `error ${res.status}`);
    return data;
}

// live dashboard: read the server-sent events with fetch (EventSource can't send x-api-key).
// reconnects after 2s if the connection drops
export function liveDashboard(onData, onStatus) {
    let stopped = false;
    let controller;
    async function connect() {
        let watchdog;
        while (!stopped) {
            try {
                controller = new AbortController();
                const res = await fetch('/api/stream', { headers: { 'x-api-key': getKey() }, signal: controller.signal });
                if (!res.ok) throw new Error('stream refused');
                onStatus(true);
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';
                // the server pings every 15s. silence for 20s = the connection is dead
                // without telling us (e.g. the api restarted behind the proxy), so reconnect
                const resetWatchdog = () => {
                    clearTimeout(watchdog);
                    watchdog = setTimeout(() => controller.abort(), 20000);
                };
                resetWatchdog();
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    resetWatchdog();
                    buffer += decoder.decode(value, { stream: true });
                    const messages = buffer.split('\n\n');
                    buffer = messages.pop();
                    for (const m of messages) {
                        const line = m.split('\n').find((l) => l.startsWith('data: '));
                        if (line) onData(JSON.parse(line.slice(6)));
                    }
                }
            } catch {}
            clearTimeout(watchdog);
            onStatus(false);
            if (!stopped) await new Promise((r) => setTimeout(r, 2000));
        }
    }
    connect();
    return () => { stopped = true; controller?.abort(); };
}

export const time = (t) => (t ? new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const ms = (n) => (n == null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${n}ms`);
