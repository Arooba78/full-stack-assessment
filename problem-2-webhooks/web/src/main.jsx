import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getKey, setKey } from './api.js';
import Dashboard from './Dashboard.jsx';
import Explorer from './Explorer.jsx';
import DeadLetters from './DeadLetters.jsx';
import './styles.css';

const TABS = { Dashboard, Events: Explorer, 'Dead letters': DeadLetters };
const DEMO_KEYS = ['key_bookshop', 'key_cafe', 'key_megastore'];

function App() {
    const [key, setKeyState] = useState(getKey());
    const [tab, setTab] = useState('Dashboard');
    const Page = TABS[tab];
    const choose = (k) => { setKey(k); setKeyState(k); };

    return (
        <div className="page">
            <header className="topbar">
                <div className="brand">Webhook<span>Relay</span></div>
                <nav className="tabs">
                    {Object.keys(TABS).map((t) => (
                        <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>
                    ))}
                </nav>
                <select value={key} onChange={(e) => choose(e.target.value)} title="tenant api key">
                    {!key && <option value="">choose tenant…</option>}
                    {DEMO_KEYS.map((k) => <option key={k} value={k}>{k.replace('key_', '')}</option>)}
                </select>
            </header>
            {key ? <Page key={key} /> : <p className="muted">Choose a tenant (demo API key) at the top right.</p>}
        </div>
    );
}

createRoot(document.getElementById('root')).render(<App />);
