import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ApiError, joinTable, tableInfo, type TableInfo } from './api';
import { Card, CardBack } from './Card';
import { TableConnection, type ClientState } from './connection';
import {
  actionPanel,
  betPresets,
  boardRows,
  choicePanel,
  discardPanel,
  ritPanel,
  tableGameName,
  clampRaise,
  errorText,
  hostRequests,
  keyNotice,
  lastActions,
  parseSession,
  potAmount,
  resultLines,
  seatModels,
  seatSpots,
  sessionKey,
  statusLine,
  turnSecondsLeft,
  type SeatModel,
  type Session,
} from './state';
import type { ClientMessage, TableView } from './types';
import './table.css';

export function TablePage({ tableId }: { tableId: string }) {
  const [session, setSession] = useState<Session | null>(() => parseSession(localStorage.getItem(sessionKey(tableId))));
  if (session === null) {
    return (
      <LoginForm
        tableId={tableId}
        onSession={(next) => {
          localStorage.setItem(sessionKey(tableId), JSON.stringify(next));
          setSession(next);
        }}
      />
    );
  }
  return (
    <TableScreen
      tableId={tableId}
      session={session}
      onSignedOut={() => {
        localStorage.removeItem(sessionKey(tableId));
        setSession(null);
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Coming in
// ---------------------------------------------------------------------------

function LoginForm({ tableId, onSession }: { tableId: string; onSession: (session: Session) => void }) {
  const [info, setInfo] = useState<TableInfo | null>(null);
  const [missing, setMissing] = useState(false);
  const [nick, setNick] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    tableInfo(tableId).then(setInfo, () => setMissing(true));
  }, [tableId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const joined = await joinTable(tableId, nick, pin);
      onSession({ token: joined.token, playerId: joined.playerId, nick: nick.trim() });
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.code : 'server-error';
      const minutes = caught instanceof ApiError && caught.retryAfterSeconds ? Math.ceil(caught.retryAfterSeconds / 60) : null;
      setError(minutes === null ? errorText(code) : `${errorText(code)}. Попробуйте через ${minutes} мин.`);
      setBusy(false);
    }
  }

  if (missing) {
    return (
      <main className="door">
        <h1 className="door-title">Такого стола нет</h1>
        <p className="door-lead">Проверьте ссылку: её присылает хост стола.</p>
      </main>
    );
  }

  return (
    <main className="door">
      <h1 className="door-title">Стол {tableId}</h1>
      {info !== null && (
        <p className="door-lead">
          Блайнды {info.smallBlind}/{info.bigBlind}, закуп {info.buyIn}. За столом {info.players}.
        </p>
      )}
      <form className="door-form" onSubmit={submit}>
        <p className="door-hint">Придумайте ник и пин-код. С ними же вы вернётесь с другого устройства.</p>
        <div className="door-row">
          <label>
            Ник
            <input value={nick} onChange={(event) => setNick(event.target.value)} maxLength={20} autoComplete="nickname" required />
          </label>
          <label>
            Пин-код
            <input
              type="password"
              inputMode="numeric"
              pattern="\d{4,12}"
              title="От 4 до 12 цифр"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
        </div>
        {error !== null && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-main" type="submit" disabled={busy}>
          Войти за стол
        </button>
      </form>
    </main>
  );
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

const LINK_TEXT: Partial<Record<ClientState['link'], string>> = {
  connecting: 'Подключаемся к столу…',
  offline: 'Нет связи с сервером. Подключаемся снова…',
};

function TableScreen({ tableId, session, onSignedOut }: { tableId: string; session: Session; onSignedOut: () => void }) {
  const [state, setState] = useState<ClientState | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [choosing, setChoosing] = useState<number | null>(null);
  const connection = useRef<TableConnection | null>(null);

  useEffect(() => {
    const link = new TableConnection(tableId, session, setState);
    connection.current = link;
    link.start();
    return () => link.stop();
  }, [tableId, session]);

  useEffect(() => {
    if (state?.link === 'signed-out') onSignedOut();
  }, [state?.link, onSignedOut]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (state?.error == null) return;
    const timer = window.setTimeout(() => connection.current?.clearError(), 4000);
    return () => window.clearTimeout(timer);
  }, [state?.error]);

  const send = (message: ClientMessage) => connection.current?.send(message);
  const view = state?.view ?? null;

  if (state?.link === 'replaced') {
    return (
      <main className="door">
        <h1 className="door-title">Стол открыт на другом устройстве</h1>
        <p className="door-lead">Здесь он закрыт. Чтобы играть отсюда, войдите снова с тем же ником и пин-кодом.</p>
        <button className="btn btn-main" type="button" onClick={onSignedOut}>
          Войти здесь
        </button>
      </main>
    );
  }

  return (
    <div className="room">
      <header className="room-bar">
        <a className="room-home" href="/">
          Blind Poker House
        </a>
        <span className="wide-only">Стол {tableId}</span>
        {view !== null && (
          <span>
            Блайнды {view.config.smallBlind}/{view.config.bigBlind}
          </span>
        )}
        {view?.hand != null && <span className="room-game">{tableGameName(view.hand)}</span>}
        {view?.hand != null && <span className="wide-only">Раздача {view.hand.handNo}</span>}
      </header>

      {state !== null && LINK_TEXT[state.link] !== undefined && (
        <p className="banner" role="status">
          {LINK_TEXT[state.link]}
        </p>
      )}

      {view !== null && (
        <>
          <Felt view={view} canSit={view.you?.seat == null && view.you?.request == null} onSit={setChoosing} />
          <div className="dock">
            <MyCorner view={view} state={state as ClientState} elapsed={now - (state as ClientState).receivedAt} />
            <ActionBar view={view} send={send} />
            <DiscardBar view={view} send={send} />
            <RunItTwiceBar view={view} send={send} />
            <ChoiceBar view={view} send={send} />
          </div>
          {choosing !== null && view.you?.seat == null && (
            <SeatRequest view={view} seat={choosing} onCancel={() => setChoosing(null)} onSend={(message) => {
              send(message);
              setChoosing(null);
            }} />
          )}
          <TableControls view={view} send={send} />
        </>
      )}

      {state?.error != null && (
        <p className="toast" role="alert">
          {errorText(state.error.code)}
        </p>
      )}
      {state !== null && state.notices.length > 0 && (
        <ul className="notices">
          {state.notices.map((text, k) => (
            <li key={k}>{text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Felt({ view, canSit, onSit }: { view: TableView; canSit: boolean; onSit: (seat: number) => void }) {
  const seats = seatModels(view);
  const spots = seatSpots(seats.length);
  const hand = view.hand;
  const actions = hand === null ? {} : lastActions(hand);
  const rows = hand === null ? [{ label: null, cards: [] as string[] }] : boardRows(hand);
  return (
    <section className="table" aria-label="Стол" data-hand={hand?.handNo ?? 0} data-phase={hand?.phase ?? 'none'}>
      <div className="rail">
        <div className="felt">
          <div className={`boards boards-${rows.length}`}>
            {rows.map((row, r) => (
              <div className="board" key={r} aria-label={row.label ?? 'Борд'}>
                {row.label !== null && <span className="board-label">{row.label}</span>}
                {[0, 1, 2, 3, 4].map((k) =>
                  row.cards[k] !== undefined ? (
                    <Card key={k} card={row.cards[k] as string} size={rows.length > 1 ? 'sm' : 'md'} />
                  ) : (
                    <span key={k} className={`card card-${rows.length > 1 ? 'sm' : 'md'} card-slot`} />
                  ),
                )}
              </div>
            ))}
          </div>
          <p className="pot">{hand !== null && potAmount(hand) > 0 ? `Банк ${potAmount(hand)}` : ' '}</p>
        </div>
      </div>
      <div className="ring">
        {seats.map((seat, k) => (
          <Seat
            key={seat.seat}
            model={seat}
            spot={spots[k] as { x: number; y: number }}
            action={actions[seat.seat]}
            canSit={canSit}
            onSit={onSit}
            showdown={hand?.phase === 'complete'}
          />
        ))}
      </div>
    </section>
  );
}

function Seat({
  model,
  spot,
  action,
  canSit,
  onSit,
  showdown,
}: {
  model: SeatModel;
  spot: { x: number; y: number };
  action: string | undefined;
  canSit: boolean;
  onSit: (seat: number) => void;
  showdown: boolean;
}) {
  const style = {
    '--x': `${spot.x}%`,
    '--y': `${spot.y}%`,
    '--bx': `${spot.x + (50 - spot.x) * 0.42}%`,
    '--by': `${spot.y + (50 - spot.y) * 0.42}%`,
  } as CSSProperties;
  if (model.empty) {
    return (
      <div className="seat seat-empty" style={style} data-seat={model.seat}>
        {canSit ? (
          <button className="seat-sit" type="button" onClick={() => onSit(model.seat)}>
            Сесть
            <span className="seat-no">место {model.seat}</span>
          </button>
        ) : (
          <span className="seat-free">{model.seat}</span>
        )}
      </div>
    );
  }
  const classes = ['seat', model.me && 'seat-me', model.toAct && 'seat-turn', model.folded && 'seat-folded', (model.away || !model.connected) && 'seat-quiet']
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <div className={classes} style={style} data-seat={model.seat}>
        {!model.me && (model.cards !== null || model.backs > 0) && (
          <div className={`seat-cards ${(model.cards?.length ?? model.backs) > 3 ? 'seat-cards-many' : ''}`}>
            {model.cards !== null
              ? model.cards.map((card) => <Card key={card} card={card} size="sm" />)
              : Array.from({ length: model.backs }, (_, k) => <CardBack key={k} />)}
          </div>
        )}
        <div className="plate">
          <span className="plate-nick">
            {model.nick}
            {model.host && <span className="plate-host" title="Хост"> ★</span>}
          </span>
          <span className="plate-stack">{model.allIn ? 'олл-ин' : model.stack}</span>
        </div>
        {action !== undefined && !showdown && <span className="seat-action">{action}</span>}
        {model.away && <span className="seat-action">отошёл</span>}
        {model.button && (
          <span className="dealer" aria-label="Баттон">
            D
          </span>
        )}
      </div>
      {model.bet > 0 && (
        <span className="bet" style={style} data-bet-seat={model.seat}>
          {model.bet}
        </span>
      )}
    </>
  );
}

function MyCorner({ view, state, elapsed }: { view: TableView; state: ClientState; elapsed: number }) {
  const hand = view.hand;
  const mine = hand?.seats.find((seat) => seat.seat === view.you?.seat) ?? null;
  const mark = hand !== null ? (state.marks[hand.handNo] ?? null) : null;
  const notice = mine !== null ? keyNotice(mark) : null;
  const choiceLeft = view.choosing === null ? null : Math.max(0, Math.ceil((view.choosing.deadline - view.serverTime - elapsed) / 1000));
  const seconds = turnSecondsLeft(view, elapsed) ?? choiceLeft;
  const myTurn = hand !== null && hand.phase !== 'complete' && hand.toAct === view.you?.seat;
  const lines = resultLines(view);
  return (
    <section className={`me ${myTurn ? 'me-turn' : ''}`}>
      <div className="me-hand">
        {mine?.cards != null ? (
          <div className={`me-cards ${mine.folded ? 'me-folded' : ''}`} aria-label="Ваши карты">
            {mine.cards.map((card) => (
              <span key={card} className={card === mine.thrown ? 'card-thrown' : undefined} title={card === mine.thrown ? 'Сброшена' : undefined}>
                <Card card={card} size={(mine.cards?.length ?? 0) > 3 ? 'md' : 'lg'} />
              </span>
            ))}
          </div>
        ) : (
          <div className="me-cards me-empty" />
        )}
        <div className="me-words">
          <p className="status" role="status">
            {statusLine(view)}
            {seconds !== null && (hand?.phase !== 'complete' || view.choosing !== null) && <span className="clock"> {seconds} с</span>}
          </p>
          {hand?.phase === 'complete' && lines.length > 1 && (
            <ul className="results">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {notice !== null && <p className={`seal seal-${mark}`}>{notice}</p>}
        </div>
      </div>
    </section>
  );
}

function SeatRequest({ view, seat, onCancel, onSend }: { view: TableView; seat: number; onCancel: () => void; onSend: (message: ClientMessage) => void }) {
  const [buyIn, setBuyIn] = useState(String(view.config.buyIn));
  return (
    <form
      className="panel"
      onSubmit={(event) => {
        event.preventDefault();
        onSend({ type: 'request-seat', seat, buyIn: Number(buyIn) });
      }}
    >
      <p>
        Место {seat}. Хост подтвердит место и закуп.
      </p>
      <label className="inline">
        Закуп
        <input inputMode="numeric" value={buyIn} onChange={(event) => setBuyIn(event.target.value)} />
      </label>
      <div className="panel-row">
        <button className="btn btn-main" type="submit">
          Попросить место
        </button>
        <button className="btn" type="button" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  );
}

function ActionBar({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const panel = actionPanel(view);
  const presets = useMemo(() => betPresets(view), [view]);
  const turnKey = `${view.hand?.handNo}:${view.hand?.history.length}`;
  const [amount, setAmount] = useState(panel?.raise?.min ?? 0);
  useEffect(() => {
    setAmount(panel?.raise?.min ?? 0);
    // A new turn starts from the smallest raise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnKey]);
  const legal = view.hand?.legal ?? null;
  if (panel === null || legal === null) return null;
  const to = clampRaise(amount, legal);
  return (
    <section className="actions" aria-label="Ваш ход">
      {panel.raise !== null && (
        <div className="sizer">
          <div className="presets">
            {presets.map((preset) => (
              <button key={preset.label} className={`chip ${preset.to === to ? 'chip-on' : ''}`} type="button" onClick={() => setAmount(preset.to)}>
                {preset.label}
              </button>
            ))}
          </div>
          <div className="sizer-row">
            <input
              type="range"
              min={panel.raise.min}
              max={panel.raise.max}
              step={1}
              value={to}
              aria-label="Размер ставки"
              onChange={(event) => setAmount(Number(event.target.value))}
            />
            <input
              className="sizer-number"
              type="number"
              min={panel.raise.min}
              max={panel.raise.max}
              value={amount}
              aria-label="Ставка, фишек"
              onChange={(event) => setAmount(Number(event.target.value))}
              onBlur={() => setAmount(to)}
            />
          </div>
        </div>
      )}
      <div className="action-row">
        <button className="btn btn-fold" type="button" onClick={() => send({ type: 'act', action: { type: 'fold' } })}>
          Пас
        </button>
        {panel.canCheck ? (
          <button className="btn" type="button" onClick={() => send({ type: 'act', action: { type: 'check' } })}>
            Чек
          </button>
        ) : (
          <button className="btn" type="button" onClick={() => send({ type: 'act', action: { type: 'call' } })}>
            {panel.callAllIn ? `Олл-ин ${panel.call}` : `Колл ${panel.call}`}
          </button>
        )}
        {panel.raise !== null && (
          <button className="btn btn-main" type="button" onClick={() => send({ type: 'act', action: { type: 'raise', to } })}>
            {to === panel.raise.max ? `Олл-ин ${to}` : `${panel.raise.word} ${to}`}
          </button>
        )}
      </div>
    </section>
  );
}

function DiscardBar({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const panel = discardPanel(view);
  const [card, setCard] = useState<string | null>(null);
  if (panel === null) return null;
  return (
    <section className="actions" aria-label="Сброс">
      <p className="bar-title">Какую карту сбросить? Её не увидит никто до конца игры.</p>
      <div className="discard-row">
        {panel.cards.map((one) => (
          <button key={one} type="button" className={`pick ${card === one ? 'pick-on' : ''}`} aria-pressed={card === one} onClick={() => setCard(one)}>
            <Card card={one} size="md" />
          </button>
        ))}
      </div>
      <div className="action-row action-row-1">
        <button className="btn btn-main" type="button" disabled={card === null} onClick={() => card !== null && send({ type: 'act', action: { type: 'discard', card } })}>
          Сбросить
        </button>
      </div>
    </section>
  );
}

function RunItTwiceBar({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  if (ritPanel(view) === null) return null;
  return (
    <section className="actions" aria-label="Раздать дважды">
      <p className="bar-title">Оставшиеся карты выйдут дважды, банк поделится по двум прогонам. Нужно согласие всех.</p>
      <div className="action-row action-row-2">
        <button className="btn" type="button" onClick={() => send({ type: 'act', action: { type: 'run-it-twice', agree: false } })}>
          Один раз
        </button>
        <button className="btn btn-main" type="button" onClick={() => send({ type: 'act', action: { type: 'run-it-twice', agree: true } })}>
          Дважды
        </button>
      </div>
    </section>
  );
}

function ChoiceBar({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const panel = choicePanel(view);
  if (panel === null) return null;
  return (
    <section className="actions" aria-label="Выбор игры">
      <p className="bar-title">Не выберете — будет {panel.fallback}.</p>
      <div className="choice-row">
        {panel.options.map((option) => (
          <button key={option.game} className="btn" type="button" onClick={() => send({ type: 'choose-game', game: option.game })}>
            {option.name}
          </button>
        ))}
      </div>
    </section>
  );
}

function TableControls({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const requests = hostRequests(view);
  const you = view.you;
  if (you === null) return null;
  const hostButtons = you.host && (!view.running || view.paused);
  if (requests.length === 0 && !hostButtons && you.seat === null) return null;
  return (
    <section className="controls">
      {requests.map((request) => (
        <div className="request" key={request.playerId}>
          <p>
            {request.nick} просит место {request.seat}, закуп {request.buyIn}
          </p>
          <div className="panel-row">
            <button className="btn btn-main" type="button" onClick={() => send({ type: 'approve', playerId: request.playerId })}>
              Посадить
            </button>
            <button className="btn" type="button" onClick={() => send({ type: 'decline', playerId: request.playerId })}>
              Отказать
            </button>
          </div>
        </div>
      ))}
      <div className="panel-row">
        {you.host && !view.running && (
          <button className="btn btn-main" type="button" onClick={() => send({ type: 'start' })}>
            Начать игру
          </button>
        )}
        {you.host && view.paused && (
          <button className="btn btn-main" type="button" onClick={() => send({ type: 'resume' })}>
            Снять паузу
          </button>
        )}
        {you.seat !== null &&
          (you.away ? (
            <button className="btn" type="button" onClick={() => send({ type: 'back' })}>
              Вернуться за стол
            </button>
          ) : (
            <button className="btn btn-quiet" type="button" onClick={() => send({ type: 'away' })}>
              Отойти
            </button>
          ))}
      </div>
    </section>
  );
}
