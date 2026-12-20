const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text) {
    return text
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

// escaped before any tag is added, so typed HTML can never run
export function markdown(source) {
    const out = [];
    let list = false;
    for (const raw of escape(source).split('\n')) {
        const item = raw.match(/^\s*[-*] (.*)/);
        if (item && !list) out.push('<ul>');
        if (!item && list) out.push('</ul>');
        list = Boolean(item);
        const heading = raw.match(/^(#{1,3}) (.*)/);
        if (item) out.push(`<li>${inline(item[1])}</li>`);
        else if (heading) out.push(`<h${heading[1].length + 2}>${inline(heading[2])}</h${heading[1].length + 2}>`);
        else if (raw.trim()) out.push(`<p>${inline(raw)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('');
}
