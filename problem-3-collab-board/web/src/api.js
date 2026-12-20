export const userId = new URLSearchParams(location.search).get('user') || 'ali';

export async function api(path, options = {}) {
    const res = await fetch(`/api${path}`, {
        ...options,
        headers: { 'content-type': 'application/json', 'x-user-id': userId },
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'request failed');
    return body;
}

export function ago(time) {
    const seconds = Math.round((Date.now() - new Date(time)) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return new Date(time).toLocaleDateString();
}

export function describe(entry, board) {
    const d = entry.data;
    const card = `"${board?.cards[d.cardId]?.title ?? d.title ?? 'a card'}"`;
    const column = (id) => `"${board?.columns[id]?.title ?? 'a column'}"`;
    switch (entry.type) {
        case 'addCard':
            return `added ${card} to ${column(d.columnId)}`;
        case 'updateCard':
            return `changed ${Object.keys(d.fields).join(', ')} of ${card}`;
        case 'moveCard':
            return `moved ${card} to ${column(d.columnId)}`;
        case 'deleteCard':
            return `deleted ${card}`;
        case 'restoreCard':
            return `restored ${card}`;
        case 'addColumn':
            return `added column "${d.title}"`;
        case 'renameColumn':
            return `renamed a column to "${d.title}"`;
        case 'moveColumn':
            return `moved column ${column(d.columnId)}`;
        case 'deleteColumn':
            return `deleted column ${column(d.columnId)}`;
        case 'restoreColumn':
            return `restored column ${column(d.columnId)}`;
        default:
            return entry.type;
    }
}
