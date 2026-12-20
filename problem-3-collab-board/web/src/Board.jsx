import { memo, useCallback, useRef, useState } from 'react';
import { visibleColumns, visibleCards, positionBetween } from '../../shared/apply.js';

const newId = () => crypto.randomUUID();

const Card = memo(function Card({ card, viewers, mark, canEdit, onOpen, onDragStart, onDragOver }) {
    return (
        <div
            className={`card ${mark ? `drop-${mark}` : ''}`}
            draggable={canEdit}
            onDragStart={(e) => onDragStart(e, card.id)}
            onDragOver={(e) => onDragOver(e, card)}
            onClick={() => onOpen(card.id)}
        >
            <div className="card-title">{card.title}</div>
            {(card.assignee || card.dueDate || viewers) && (
                <div className="card-meta">
                    {card.assignee && <span className="chip">{card.assignee}</span>}
                    {card.dueDate && <span className="chip due">{card.dueDate}</span>}
                    {viewers && <span className="chip viewing">👁 {viewers}</span>}
                </div>
            )}
        </div>
    );
});

export function Board({ client, view, canEdit, viewersOf, onOpen }) {
    const dragging = useRef(null);
    const [drop, setDrop] = useState(null);
    const dropRef = useRef(null);
    const mark = (next) => {
        dropRef.current = next;
        setDrop(next);
    };
    const columns = visibleColumns(view);

    const act = (op) => {
        const error = client.change(op);
        if (error) alert(error);
    };

    const onDragStart = useCallback((e, cardId) => {
        dragging.current = { cardId };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', cardId);
    }, []);

    const onCardOver = useCallback((e, card) => {
        if (!dragging.current?.cardId) return;
        e.preventDefault();
        e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        const above = e.clientY < box.top + box.height / 2;
        const now = dropRef.current;
        if (now?.cardId !== card.id || now.above !== above) mark({ columnId: card.columnId, cardId: card.id, above });
    }, []);

    const onColumnOver = (e, columnId) => {
        if (!dragging.current) return;
        e.preventDefault();
        const now = dropRef.current;
        if (dragging.current.cardId && (now?.columnId !== columnId || now.cardId)) mark({ columnId });
        if (dragging.current.columnId) {
            const left = e.clientX < e.currentTarget.getBoundingClientRect().left + e.currentTarget.offsetWidth / 2;
            if (now?.column !== columnId || now.left !== left) mark({ column: columnId, left });
        }
    };

    const onDrop = (e) => {
        e.preventDefault();
        const moving = dragging.current;
        const drop = dropRef.current;
        dragging.current = null;
        mark(null);
        if (!moving || !drop) return;

        if (moving.cardId && drop.columnId) {
            const list = visibleCards(view, drop.columnId).filter((c) => c.id !== moving.cardId);
            let index = list.length;
            if (drop.cardId) index = list.findIndex((c) => c.id === drop.cardId) + (drop.above ? 0 : 1);
            const position = positionBetween(list[index - 1]?.position, list[index]?.position);
            act({ type: 'moveCard', cardId: moving.cardId, columnId: drop.columnId, position });
        }
        if (moving.columnId && drop.column && drop.column !== moving.columnId) {
            const list = columns.filter((c) => c.id !== moving.columnId);
            const index = list.findIndex((c) => c.id === drop.column) + (drop.left ? 0 : 1);
            act({ type: 'moveColumn', columnId: moving.columnId, position: positionBetween(list[index - 1]?.position, list[index]?.position) });
        }
    };

    const addCard = (columnId) => {
        const title = prompt('Card title');
        if (!title) return;
        const last = visibleCards(view, columnId).at(-1);
        act({ type: 'addCard', cardId: newId(), columnId, title, position: positionBetween(last?.position, null) });
    };

    const addColumn = () => {
        const title = prompt('Column name');
        if (title) act({ type: 'addColumn', columnId: newId(), title, position: positionBetween(columns.at(-1)?.position, null) });
    };

    const renameColumn = (column) => {
        const title = prompt('Rename column', column.title);
        if (title && title !== column.title) act({ type: 'renameColumn', columnId: column.id, title });
    };

    return (
        <div className="board" onDrop={onDrop} onDragEnd={() => mark(null)}>
            {columns.map((column) => {
                const cards = visibleCards(view, column.id);
                const columnMark = drop?.column === column.id ? (drop.left ? 'col-left' : 'col-right') : '';
                return (
                    <section
                        key={column.id}
                        className={`column ${drop?.columnId === column.id && !drop.cardId ? 'drop-end' : ''} ${columnMark}`}
                        onDragOver={(e) => onColumnOver(e, column.id)}
                    >
                        <header
                            className="column-head"
                            draggable={canEdit}
                            onDragStart={(e) => {
                                dragging.current = { columnId: column.id };
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', column.id);
                            }}
                        >
                            <h2 onDoubleClick={() => canEdit && renameColumn(column)}>{column.title}</h2>
                            <span className="count">{cards.length}</span>
                            {canEdit && (
                                <span className="column-actions">
                                    <button title="Rename" onClick={() => renameColumn(column)}>✎</button>
                                    <button
                                        title="Delete column"
                                        onClick={() => confirm(`Delete "${column.title}" and hide its ${cards.length} cards?`) && act({ type: 'deleteColumn', columnId: column.id })}
                                    >
                                        ✕
                                    </button>
                                </span>
                            )}
                        </header>
                        <div className="cards">
                            {cards.map((card) => (
                                <Card
                                    key={card.id}
                                    card={card}
                                    viewers={viewersOf[card.id]}
                                    mark={drop?.cardId === card.id ? (drop.above ? 'above' : 'below') : null}
                                    canEdit={canEdit}
                                    onOpen={onOpen}
                                    onDragStart={onDragStart}
                                    onDragOver={onCardOver}
                                />
                            ))}
                        </div>
                        {canEdit && (
                            <button className="add" onClick={() => addCard(column.id)}>
                                + Add a card
                            </button>
                        )}
                    </section>
                );
            })}
            {canEdit && (
                <button className="add-column" onClick={addColumn}>
                    + Add a column
                </button>
            )}
        </div>
    );
}
