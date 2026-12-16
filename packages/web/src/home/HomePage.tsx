import { useState, type FormEvent } from 'react';
import { ApiError, createTable } from '../table/api';
import { DOOR_DEFAULTS, errorText, gameNote, gameTitle, inBigBlinds, sessionKey } from '../table/state';
import { DoorFelt } from './DoorFelt';
import '../table/table.css';
import './door.css';
import '@fontsource/playfair-display/latin-800.css';

const ALL_GAMES = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];

/** The board on the felt of the front door. */
const HERO = ['As', 'Kh', 'Qd', 'Jc', 'Ts'];

/** The front door: what this is, and a table for whoever holds the owner code. */
export function HomePage() {
  const [form, setForm] = useState({
    ownerCode: '',
    nick: '',
    pin: '',
    smallBlind: String(DOOR_DEFAULTS.smallBlind),
    bigBlind: String(DOOR_DEFAULTS.bigBlind),
    buyIn: String(DOOR_DEFAULTS.buyIn),
  });
  const [games, setGames] = useState<string[]>([...DOOR_DEFAULTS.games]);
  const [mode, setMode] = useState<'sequence' | 'dealers-choice'>(DOOR_DEFAULTS.mode);
  const [twice, setTwice] = useState<boolean>(DOOR_DEFAULTS.runItTwice);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });
  const toggle = (game: string) => setGames(games.includes(game) ? games.filter((one) => one !== game) : [...games, game]);
  const buyInBlinds = Number(form.buyIn) > 0 && Number(form.bigBlind) > 0 ? inBigBlinds(Number(form.buyIn), Number(form.bigBlind)) : '';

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
    <main className="door door-home">
      <section className="door-hero">
        <DoorFelt cards={HERO} />
        <h1 className="door-title">Blind Poker House</h1>
        <p className="door-lead">
          Закрытый стол для своей компании. Колоду каждой раздачи вместе тасуют сервер и устройства игроков, а после игры любой может её
          пересчитать.
        </p>
        <p className="door-note">Чтобы сесть за стол, откройте ссылку, которую прислал хост.</p>
        <a className="door-verify" href="/verify">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2.5 4.5 5.5v5.7c0 4.6 3.1 8.6 7.5 10.3 4.4-1.7 7.5-5.7 7.5-10.3V5.5L12 2.5Zm-1.2 13.4-3.4-3.4 1.4-1.4 2 2 4.6-4.6 1.4 1.4-6 6Z" />
          </svg>
          Проверить файл раскрытия стола
        </a>
      </section>

      <form className="door-sheet sheet-form" onSubmit={submit}>
        <div className="door-head">
          <h2>Открыть стол</h2>
          <p>Вы будете хостом: сажаете игроков и меняете настройки по ходу игры.</p>
        </div>

        <div className="door-group">
          <label className="door-field">
            <span>Код владельца</span>
            <input type="password" autoComplete="off" value={form.ownerCode} onChange={set('ownerCode')} required />
          </label>
          <div className="door-pair">
            <label className="door-field">
              <span>Ваш ник</span>
              <input value={form.nick} onChange={set('nick')} maxLength={20} autoComplete="nickname" required />
            </label>
            <label className="door-field">
              <span>Пин-код</span>
              <input
                type="password"
                inputMode="numeric"
                pattern="\d{4,12}"
                title="От 4 до 12 цифр"
                value={form.pin}
                onChange={set('pin')}
                autoComplete="off"
                required
              />
            </label>
          </div>
        </div>

        <div className="door-group door-stakes">
          <div className="door-field">
            <span id="door-blinds">Блайнды</span>
            <div className="door-blinds" role="group" aria-labelledby="door-blinds">
              <input aria-label="Малый блайнд" inputMode="numeric" value={form.smallBlind} onChange={set('smallBlind')} required />
              <span aria-hidden="true">/</span>
              <input aria-label="Большой блайнд" inputMode="numeric" value={form.bigBlind} onChange={set('bigBlind')} required />
            </div>
          </div>
          <label className="door-field">
            <span>Закуп</span>
            <div className="door-unit">
              <input inputMode="numeric" value={form.buyIn} onChange={set('buyIn')} required />
              {buyInBlinds !== '' && <small>{buyInBlinds}</small>}
            </div>
          </label>
        </div>

        <fieldset className="door-group door-games">
          <legend>Игры</legend>
          <div className="door-chips">
            {ALL_GAMES.map((game) => (
              <button key={game} type="button" className="door-chip" aria-pressed={games.includes(game)} onClick={() => toggle(game)}>
                <b>{gameTitle(game)}</b>
                <small>{gameNote(game)}</small>
              </button>
            ))}
          </div>
          {games.length > 1 && (
            <div className="door-field door-order">
              <span id="door-mode">Какая игра следующая</span>
              <div className="door-seg" role="group" aria-labelledby="door-mode">
                <button type="button" aria-pressed={mode === 'sequence'} onClick={() => setMode('sequence')}>
                  По очереди
                </button>
                <button type="button" aria-pressed={mode === 'dealers-choice'} onClick={() => setMode('dealers-choice')}>
                  Выбирает баттон
                </button>
              </div>
            </div>
          )}
          {games.length === 0 && <p className="door-hint-line">Выберите хотя бы одну игру.</p>}
        </fieldset>

        <label className="door-switch">
          <span>
            <b>Run it twice</b>
            <small>При олл-ине борд можно раздать дважды</small>
          </span>
          <input type="checkbox" role="switch" checked={twice} onChange={(event) => setTwice(event.target.checked)} />
        </label>

        {error !== null && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-main door-go" type="submit" disabled={busy || games.length === 0}>
          {busy ? 'Открываем стол…' : 'Открыть стол'}
        </button>
      </form>
    </main>
  );
}
