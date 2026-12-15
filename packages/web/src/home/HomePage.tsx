import { useState, type FormEvent } from 'react';
import { ApiError, createTable } from '../table/api';
import { errorText, gameTitle, sessionKey } from '../table/state';

const ALL_GAMES = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];
import '../table/table.css';

/** The front door: what this is, and a table for whoever holds the owner code. */
export function HomePage() {
  const [form, setForm] = useState({ ownerCode: '', nick: '', pin: '', smallBlind: '1', bigBlind: '2', buyIn: '200' });
  const [games, setGames] = useState<string[]>(['texas']);
  const [mode, setMode] = useState<'sequence' | 'dealers-choice'>('sequence');
  const [twice, setTwice] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await createTable({
        ownerCode: form.ownerCode,
        nick: form.nick,
        pin: form.pin,
        smallBlind: Number(form.smallBlind),
        bigBlind: Number(form.bigBlind),
        buyIn: Number(form.buyIn),
        games: ALL_GAMES.filter((game) => games.includes(game)),
        mode,
        runItTwice: twice,
      });
      localStorage.setItem(sessionKey(created.tableId), JSON.stringify({ token: created.token, playerId: created.playerId, nick: form.nick.trim() }));
      window.location.assign(created.link);
    } catch (caught) {
      setError(errorText(caught instanceof ApiError ? caught.code : 'server-error'));
      setBusy(false);
    }
  }

  return (
    <main className="door">
      <h1 className="door-title">Blind Poker House</h1>
      <p className="door-lead">Закрытый стол для своей компании. Колоду каждой раздачи вместе тасуют сервер и устройства игроков, после игры её может пересчитать любой.</p>
      <p className="door-lead">Чтобы сесть за стол, откройте ссылку, которую прислал хост.</p>
      <form className="door-form" onSubmit={submit}>
        <h2>Открыть стол</h2>
        <label>
          Код владельца
          <input type="password" autoComplete="off" value={form.ownerCode} onChange={set('ownerCode')} required />
        </label>
        <div className="door-row">
          <label>
            Ваш ник
            <input value={form.nick} onChange={set('nick')} maxLength={20} required />
          </label>
          <label>
            Пин-код
            <input inputMode="numeric" pattern="\d{4,12}" value={form.pin} onChange={set('pin')} required />
          </label>
        </div>
        <div className="door-row door-row-3">
          <label>
            Малый блайнд
            <input inputMode="numeric" value={form.smallBlind} onChange={set('smallBlind')} required />
          </label>
          <label>
            Большой
            <input inputMode="numeric" value={form.bigBlind} onChange={set('bigBlind')} required />
          </label>
          <label>
            Закуп
            <input inputMode="numeric" value={form.buyIn} onChange={set('buyIn')} required />
          </label>
        </div>
        <fieldset className="games">
          <legend>Игры</legend>
          {ALL_GAMES.map((game) => (
            <label key={game} className="check">
              <input
                type="checkbox"
                checked={games.includes(game)}
                onChange={(event) => setGames(event.target.checked ? [...games, game] : games.filter((one) => one !== game))}
              />
              {gameTitle(game)}
            </label>
          ))}
        </fieldset>
        <div className="door-row">
          <label>
            Как выбирается игра
            <select value={mode} onChange={(event) => setMode(event.target.value as 'sequence' | 'dealers-choice')}>
              <option value="sequence">По очереди</option>
              <option value="dealers-choice">Выбирает баттон</option>
            </select>
          </label>
          <label className="check check-tall">
            <input type="checkbox" checked={twice} onChange={(event) => setTwice(event.target.checked)} />
            Run it twice
          </label>
        </div>
        {error !== null && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-main" type="submit" disabled={busy || games.length === 0}>
          Открыть стол
        </button>
      </form>
      <p className="door-foot">
        <a href="/verify">Проверить файл раскрытия стола</a>
      </p>
    </main>
  );
}
