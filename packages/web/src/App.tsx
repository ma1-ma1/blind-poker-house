import { useEffect, useState } from 'react';

type ServerState = 'checking' | 'online' | 'offline';

const STATE_TEXT: Record<ServerState, string> = {
  checking: 'Проверяем сервер…',
  online: 'Сервер на связи',
  offline: 'Сервер не отвечает',
};

export function App() {
  const [state, setState] = useState<ServerState>('checking');

  useEffect(() => {
    let cancelled = false;

    fetch('/health')
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('bad status'))))
      .then((body: { ok?: boolean }) => {
        if (!cancelled) setState(body.ok ? 'online' : 'offline');
      })
      .catch(() => {
        if (!cancelled) setState('offline');
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="stub">
      <h1>Blind Poker House</h1>
      <p>Стол ещё строится. Играть пока нельзя.</p>
      <p className={`status status-${state}`}>{STATE_TEXT[state]}</p>
      <p className="stub-link">
        <a href="/verify">Проверить файл раскрытия стола</a>
      </p>
    </main>
  );
}
