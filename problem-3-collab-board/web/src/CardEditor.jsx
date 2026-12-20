import { useEffect, useState } from 'react';
import { api, ago, describe } from './api.js';
import { markdown } from './markdown.js';

export function CardEditor({ client, view, cardId, canEdit, members, others, onClose }) {
    const card = view.cards[cardId];
    const [draft, setDraft] = useState(card);
    const [focused, setFocused] = useState(false);
    const [writing, setWriting] = useState(false);
    const [history, setHistory] = useState([]);

    useEffect(() => {
        client.look(cardId);
        return () => client.look(null);
    }, [client, cardId]);

    useEffect(() => {
        if (!focused) setDraft(card);
    }, [card, focused]);

    useEffect(() => {
        api(`/boards/${view.id}/history?cardId=${encodeURIComponent(cardId)}`).then(setHistory, () => {});
    }, [view.id, view.seq, cardId]);

    if (!card) return null;

    const save = (name, value) => {
        if (card[name] === value) return;
        const error = client.change({ type: 'updateCard', cardId, fields: { [name]: value } });
        if (error) {
            alert(error);
            setDraft(card);
        }
    };

    const field = (name) => ({
        value: draft[name] ?? '',
        disabled: !canEdit || card.deleted,
        onChange: (e) => setDraft({ ...draft, [name]: e.target.value }),
        onFocus: () => setFocused(true),
        onBlur: (e) => {
            setFocused(false);
            if (name === 'description') setWriting(false);
            save(name, e.target.value === '' && name !== 'description' && name !== 'title' ? null : e.target.value);
        },
    });

    return (
        <div className="overlay" onClick={onClose}>
            <div className="editor" onClick={(e) => e.stopPropagation()}>
                <button className="close" onClick={onClose}>✕</button>
                {card.deleted && (
                    <div className="notice">
                        This card was deleted.
                        {canEdit && <button onClick={() => client.change({ type: 'restoreCard', cardId })}>Restore it</button>}
                    </div>
                )}
                {others.length > 0 && <div className="also">Also here: {others.join(', ')}</div>}
                <input className="title-input" {...field('title')} />
                <p className="where">in {view.columns[card.columnId]?.title}</p>

                <div className="row">
                    <label>
                        Assignee
                        <select {...field('assignee')} onChange={(e) => save('assignee', e.target.value || null)}>
                            <option value="">nobody</option>
                            {members.map((m) => (
                                <option key={m.userId} value={m.userId}>{m.userId}</option>
                            ))}
                        </select>
                    </label>
                    <label>
                        Due date
                        <input type="date" {...field('dueDate')} onChange={(e) => save('dueDate', e.target.value || null)} />
                    </label>
                </div>

                <div className="description-head">
                    <h3>Description</h3>
                    {canEdit && !card.deleted && <button onMouseDown={(e) => e.preventDefault()} onClick={() => {
                                if (writing) {
                                    save('description', draft.description);
                                    setFocused(false);
                                }
                                setWriting(!writing);
                            }}>{writing ? 'Preview' : 'Edit'}</button>}
                </div>
                {writing && canEdit ? (
                    <textarea rows={8} placeholder="Markdown: **bold**, *italic*, - lists, # headings" {...field('description')} autoFocus />
                ) : (
                    <div className="markdown" dangerouslySetInnerHTML={{ __html: markdown(card.description) || '<p class="muted">No description</p>' }} />
                )}

                {canEdit && !card.deleted && (
                    <button
                        className="danger"
                        onClick={() => {
                            client.change({ type: 'deleteCard', cardId });
                            onClose();
                        }}
                    >
                        Delete card
                    </button>
                )}

                <h3>Activity</h3>
                <ul className="history">
                    {history.map((h) => (
                        <li key={h.seq}>
                            <b>{h.userId}</b> {describe(h, view)} <span className="muted">{ago(h.at)}</span>
                        </li>
                    ))}
                    {history.length === 0 && <li className="muted">No changes yet</li>}
                </ul>
            </div>
        </div>
    );
}
