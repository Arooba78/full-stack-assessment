import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
    const [status, setStatus] = useState('connecting…');

    useEffect(() => {
        const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
        const socket = new WebSocket(`${scheme}://${location.host}/ws?board=1&user=ali`);
        socket.onmessage = (e) => setStatus(`connected, server sent: ${JSON.parse(e.data).type}`);
        socket.onclose = () => setStatus('disconnected');
        return () => socket.close();
    }, []);

    return (
        <div style={{ fontFamily: 'sans-serif', padding: 24 }}>
            <h1>Board</h1>
            <p>{status}</p>
        </div>
    );
}

createRoot(document.getElementById('root')).render(<App />);
