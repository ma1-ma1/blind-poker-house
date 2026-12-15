import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { ApiError, joinTable, tableInfo, type TableInfo } from './api';
import { Card, CardBack } from './Card';
import { TableConnection, type ClientState } from './connection';
import {
  actionPanel,
  betPresets,
  boardRows,
  canChat,
  canReact,
  chatLines,
  chatUnread,
  choicePanel,
  liveReactions,
  type Reaction,
  gameTitle,
  logText,
  ownKeysCheck,
  rebuyPanel,
  rebuyRequests,
  showPanel,
  summaryText,
  settingsChanges,
  settingsForm,
  tableChart,
  timeBankButton,
  voteOptions,
  type SettingsForm,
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
import type { KeyRing } from './protocol';
import { REACTIONS, type ClientMessage, type TableView } from './types';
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
  const [menu, setMenu] = useState(false);
  const [chat, setChat] = useState(false);
  const [seen, setSeen] = useState(() => loadSeen(tableId));
  const view0 = state?.view ?? null;
  const newest = view0?.chat.at(-1)?.seq ?? 0;
  // An open chat is read.
  useEffect(() => {
    if (chat && newest > seen) {
      setSeen(newest);
      saveSeen(tableId, newest);
    }
  }, [chat, newest, seen, tableId]);
  const unread = view0 === null || chat ? 0 : chatUnread(view0, seen);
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
          <Felt
            view={view}
            canSit={view.you?.seat == null && view.you?.request == null}
            onSit={setChoosing}
            reactions={liveReactions((state as ClientState).reactions, now)}
          />
          <div className="dock">
            <MyCorner view={view} state={state as ClientState} elapsed={now - (state as ClientState).receivedAt} send={send} />
            <ActionBar view={view} send={send} />
            <RebuyBar view={view} send={send} elapsed={now - (state as ClientState).receivedAt} />
            <ShowBar view={view} send={send} />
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
          {view.closed !== null && <ClosedPanel view={view} ownKeys={() => connection.current?.ownKeys() ?? {}} />}
          <TableControls view={view} send={send} menu={menu} onMenu={() => setMenu(!menu)} chat={chat} onChat={() => setChat(!chat)} unread={unread} />
          {chat && <ChatPanel view={view} send={send} />}
          {menu && <TableMenu view={view} send={send} log={(state as ClientState).log} />}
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

function Felt({ view, canSit, onSit, reactions }: { view: TableView; canSit: boolean; onSit: (seat: number) => void; reactions: Reaction[] }) {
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
            reaction={reactions.find((reaction) => reaction.seat === seat.seat)?.emoji}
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
  reaction,
}: {
  model: SeatModel;
  spot: { x: number; y: number };
  action: string | undefined;
  canSit: boolean;
  onSit: (seat: number) => void;
  showdown: boolean;
  reaction: string | undefined;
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
          <button className="seat-sit" type="button" aria-label={`Сесть на место ${model.seat}`} onClick={() => onSit(model.seat)}>
            <span className="seat-word">Сесть</span>
            <span className="seat-no">место {model.seat}</span>
            <span className="seat-num">{model.seat}</span>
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
        {reaction !== undefined && (
          <span className="reaction" key={reaction} aria-label={`Реакция ${reaction}`}>
            {reaction}
          </span>
        )}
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

function MyCorner({ view, state, elapsed, send }: { view: TableView; state: ClientState; elapsed: number; send: (message: ClientMessage) => void }) {
  const time = timeBankButton(view);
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
          {time !== null && (
            <button className="chip chip-time" type="button" onClick={() => send({ type: 'buy-time' })}>
              {time.label}
            </button>
          )}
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
  if (view.you?.left === true) {
    return (
      <div className="panel">
        <p>
          Место {seat}: вы вернётесь со стеком {view.you.stack}, хост для этого не нужен.
        </p>
        <div className="panel-row">
          <button className="btn btn-main" type="button" onClick={() => onSend({ type: 'request-seat', seat, buyIn: 1 })}>
            Вернуться за стол
          </button>
          <button className="btn" type="button" onClick={onCancel}>
            Отмена
          </button>
        </div>
      </div>
    );
  }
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

function TableControls({
  view,
  send,
  menu,
  onMenu,
  chat,
  onChat,
  unread,
}: {
  view: TableView;
  send: (message: ClientMessage) => void;
  menu: boolean;
  onMenu: () => void;
  chat: boolean;
  onChat: () => void;
  unread: number;
}) {
  const requests = hostRequests(view);
  const rebuys = rebuyRequests(view);
  const you = view.you;
  if (you === null) return null;
  return (
    <section className="controls">
      {rebuys.map((request) => (
        <div className="request" key={`rebuy-${request.playerId}`}>
          <p>
            {request.nick} просит докуп {request.amount}
          </p>
          <div className="panel-row">
            <button className="btn btn-main" type="button" onClick={() => send({ type: 'approve-rebuy', playerId: request.playerId })}>
              Подтвердить
            </button>
            <button className="btn" type="button" onClick={() => send({ type: 'decline-rebuy', playerId: request.playerId })}>
              Отказать
            </button>
          </div>
        </div>
      ))}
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
          view.closed === null &&
          (you.away ? (
            <button className="btn" type="button" onClick={() => send({ type: 'back' })}>
              Вернуться за стол
            </button>
          ) : (
            <button className="btn btn-quiet" type="button" onClick={() => send({ type: 'away' })}>
              Отойти
            </button>
          ))}
        <button className="btn btn-quiet room-menu" type="button" aria-expanded={menu} onClick={onMenu}>
          {menu ? 'Закрыть меню стола' : 'Стол: таблица и настройки'}
        </button>
        <button className="btn btn-quiet room-chat" type="button" aria-expanded={chat} onClick={onChat}>
          {chat ? 'Свернуть чат' : 'Чат'}
          {unread > 0 && (
            <span className="unread" aria-label={`непрочитанных: ${unread}`}>
              {unread}
            </span>
          )}
        </button>
      </div>
      {canReact(view) && (
        <div className="reactions" aria-label="Реакции">
          {REACTIONS.map((emoji) => (
            <button key={emoji} className="react" type="button" aria-label={`Реакция ${emoji}`} onClick={() => send({ type: 'react', emoji })}>
              {emoji}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function RebuyBar({ view, send, elapsed }: { view: TableView; send: (message: ClientMessage) => void; elapsed: number }) {
  const panel = rebuyPanel(view, elapsed);
  const [amount, setAmount] = useState('');
  // Only a player out of chips gets the bar; with chips the table menu has the rebuy.
  if (panel === null || view.you?.stack !== 0) return null;
  if (panel.waiting !== null) {
    return (
      <section className="actions" aria-label="Докуп">
        <p className="bar-title">Хост подтвердит докуп {panel.waiting}.</p>
      </section>
    );
  }
  const other = Number(amount);
  return (
    <section className="actions" aria-label="Докуп">
      {panel.secondsLeft !== null && (
        <p className="bar-title">
          Следующая раздача ждёт вас <span className="clock">{panel.secondsLeft} с</span>
        </p>
      )}
      <div className="rebuy-row">
        <button className="btn btn-main" type="button" onClick={() => send({ type: 'rebuy', amount: panel.quick })}>
          Докупить {panel.quick}
        </button>
        <form
          className="rebuy-other"
          onSubmit={(event) => {
            event.preventDefault();
            if (Number.isSafeInteger(other) && other > 0) send({ type: 'rebuy', amount: other });
          }}
        >
          <input inputMode="numeric" placeholder="Другая сумма" aria-label="Другая сумма" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <button className="btn" type="submit" disabled={!(Number.isSafeInteger(other) && other > 0)}>
            Докупить
          </button>
        </form>
      </div>
    </section>
  );
}

const ALL_GAMES = ['texas', 'super-texas', 'pineapple', 'omaha-4', 'omaha-5', 'omaha-4-double', 'omaha-5-double'];

function TableMenu({ view, send, log }: { view: TableView; send: (message: ClientMessage) => void; log: ClientState['log'] }) {
  const [closing, setClosing] = useState(false);
  const you = view.you;
  const rows = tableChart(view);
  const rebuy = rebuyPanel(view, 0);
  const [more, setMore] = useState('');
  const others = view.players.filter((player) => player.playerId !== you?.playerId);
  const votes = voteOptions(view);
  return (
    <section className="menu" aria-label="Стол">
      <h2>Таблица стола</h2>
      {rows.length === 0 ? (
        <p className="menu-note">Пока никто не сел.</p>
      ) : (
        <Chart rows={rows} />
      )}
      <LogBlock view={view} send={send} log={log} />
      {you?.host === true && view.closed === null && (
        <div className="menu-block">
          {closing ? (
            <div className="panel-row">
              <button className="btn btn-main" type="button" onClick={() => send({ type: 'close-table' })}>
                Да, закрыть стол
              </button>
              <button className="btn btn-quiet" type="button" onClick={() => setClosing(false)}>
                Не закрывать
              </button>
            </div>
          ) : (
            <button className="btn btn-quiet" type="button" disabled={view.closing} onClick={() => setClosing(true)}>
              {view.closing ? 'Стол закроется после этой раздачи' : 'Закрыть стол'}
            </button>
          )}
          <p className="menu-note">После закрытия раздач больше не будет, а все секреты раздач откроются для проверки.</p>
        </div>
      )}


      {you !== null && you.seat !== null && (
        <div className="menu-block">
          {rebuy !== null && you.stack > 0 && rebuy.waiting === null && (
            <form
              className="panel-row"
              onSubmit={(event) => {
                event.preventDefault();
                const amount = Number(more);
                if (Number.isSafeInteger(amount) && amount > 0) send({ type: 'rebuy', amount });
                setMore('');
              }}
            >
              <input inputMode="numeric" placeholder="Сколько фишек" aria-label="Докуп, фишек" value={more} onChange={(event) => setMore(event.target.value)} />
              <button className="btn" type="submit">
                Попросить докуп
              </button>
            </form>
          )}
          {rebuy?.waiting != null && <p className="menu-note">Хост подтвердит докуп {rebuy.waiting}.</p>}
          {rebuy !== null && (
            <button className="btn btn-quiet" type="button" onClick={() => send({ type: 'leave-seat' })}>
              Выйти из-за стола
            </button>
          )}
        </div>
      )}

      {you?.host === true && <HostSettings view={view} send={send} />}

      {you?.host === true && others.length > 0 && (
        <div className="menu-block">
          <h3>Игроки</h3>
          {others.map((player) => (
            <div className="menu-player" key={player.playerId}>
              <span>{player.nick}</span>
              <div className="panel-row">
                <button className="btn btn-quiet" type="button" onClick={() => send({ type: 'reset-pin', playerId: player.playerId })}>
                  Сбросить пин-код
                </button>
                {player.seat !== null && (
                  <button className="btn btn-quiet" type="button" onClick={() => send({ type: 'transfer-host', playerId: player.playerId })}>
                    Передать право хоста
                  </button>
                )}
              </div>
            </div>
          ))}
          <p className="menu-note">После сброса игрок входит со своим ником и задаёт новый пин-код.</p>
        </div>
      )}

      {you?.owner === true && !you.host && (
        <div className="menu-block">
          <button className="btn btn-main" type="button" onClick={() => send({ type: 'take-host' })}>
            Забрать право хоста
          </button>
        </div>
      )}

      {you !== null && you.seat !== null && !you.host && votes.length > 0 && (
        <div className="menu-block">
          <h3>Временный хост</h3>
          <p className="menu-note">Решает большинство игроков за столом на связи.</p>
          {votes.map((option) => (
            <div className="menu-player" key={option.playerId}>
              <span>
                {option.nick}
                {option.votes > 0 && <span className="chart-note"> {option.votes} гол.</span>}
              </span>
              <button className={`btn ${option.mine ? 'btn-main' : 'btn-quiet'}`} type="button" disabled={option.mine} onClick={() => send({ type: 'vote-host', playerId: option.playerId })}>
                {option.mine ? 'Ваш голос' : 'Голосовать'}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function HostSettings({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  // What is set now, with what waits for the next hand.
  const base = { ...view.config, ...view.configNext };
  const [form, setForm] = useState<SettingsForm>(() => settingsForm(base));
  const changes = settingsChanges(form, base);
  const changed = Object.keys(changes).length > 0;
  const number = (key: keyof SettingsForm) => (event: { target: { value: string } }) => setForm({ ...form, [key]: Number(event.target.value) });
  return (
    <form
      className="menu-block settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) send({ type: 'set-config', changes });
      }}
    >
      <h3>Настройки стола</h3>
      <div className="settings-grid">
        <label>
          Малый блайнд
          <input inputMode="numeric" value={form.smallBlind} onChange={number('smallBlind')} />
        </label>
        <label>
          Большой блайнд
          <input inputMode="numeric" value={form.bigBlind} onChange={number('bigBlind')} />
        </label>
        <label>
          Закуп
          <input inputMode="numeric" value={form.buyIn} onChange={number('buyIn')} />
        </label>
        <label>
          Ход, секунд
          <input inputMode="numeric" value={form.turnSeconds} onChange={number('turnSeconds')} />
        </label>
        <label>
          Пауза, секунд
          <input inputMode="numeric" value={form.pauseSeconds} onChange={number('pauseSeconds')} />
        </label>
        <label>
          Доп. время, секунд
          <input inputMode="numeric" value={form.timeSeconds} onChange={number('timeSeconds')} />
        </label>
        <label>
          Цена доп. времени
          <input inputMode="numeric" value={form.timePrice} onChange={number('timePrice')} />
        </label>
        <label>
          Бомб-пот, больших блайндов
          <input inputMode="numeric" value={form.bombBigBlinds} onChange={number('bombBigBlinds')} />
        </label>
      </div>
      <fieldset className="games">
        <legend>Игры</legend>
        {ALL_GAMES.map((game) => (
          <label key={game} className="check">
            <input
              type="checkbox"
              checked={form.games.includes(game)}
              onChange={(event) =>
                setForm({ ...form, games: ALL_GAMES.filter((one) => (one === game ? event.target.checked : form.games.includes(one))) })
              }
            />
            {gameTitle(game)}
          </label>
        ))}
      </fieldset>
      <div className="settings-row">
        <label>
          Как выбирается игра
          <select value={form.mode} onChange={(event) => setForm({ ...form, mode: event.target.value as SettingsForm['mode'] })}>
            <option value="sequence">По очереди</option>
            <option value="dealers-choice">Выбирает баттон</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={form.bombPot} onChange={(event) => setForm({ ...form, bombPot: event.target.checked })} />
          Бомб-пот в 4-2 и 5-2
        </label>
        <label className="check">
          <input type="checkbox" checked={form.runItTwice} onChange={(event) => setForm({ ...form, runItTwice: event.target.checked })} />
          Run it twice
        </label>
      </div>
      {view.configNext !== null && <p className="menu-note">Изменения вступят в силу со следующей раздачи.</p>}
      <div className="panel-row">
        <button className="btn btn-main" type="submit" disabled={!changed || form.games.length === 0}>
          Сохранить
        </button>
        <button className="btn btn-quiet" type="button" disabled={!changed} onClick={() => setForm(settingsForm(base))}>
          Как было
        </button>
      </div>
    </form>
  );
}

function Chart({ rows }: { rows: ReturnType<typeof tableChart> }) {
  const sign = (value: number): string => (value > 0 ? `+${value}` : String(value));
  return (
    <table className="chart">
      <thead>
        <tr>
          <th scope="col">Игрок</th>
          <th scope="col">Закуп</th>
          <th scope="col">Стек</th>
          <th scope="col">Итог</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.playerId} className={row.me ? 'chart-me' : undefined}>
            <th scope="row">
              {row.nick}
              {row.note !== null && <span className="chart-note"> {row.note}</span>}
            </th>
            <td>{row.buyIns}</td>
            <td>{row.stack}</td>
            <td className={row.result > 0 ? 'up' : row.result < 0 ? 'down' : undefined}>{sign(row.result)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LogBlock({ view, send, log }: { view: TableView; send: (message: ClientMessage) => void; log: ClientState['log'] }) {
  const [open, setOpen] = useState(false);
  const entries = (log ?? []).map(logText);
  const download = () => {
    const text = entries.map((entry) => [entry.title, ...entry.lines].filter((line) => line !== null).join('\n')).join('\n\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `bph-${view.tableId}-log.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="menu-block">
      <h3>Лог раздач</h3>
      <div className="panel-row">
        <button
          className="btn btn-quiet"
          type="button"
          onClick={() => {
            send({ type: 'get-log' });
            setOpen(true);
          }}
        >
          {open ? 'Обновить лог' : 'Показать лог'}
        </button>
        {open && log !== null && log.length > 0 && (
          <button className="btn btn-quiet" type="button" onClick={download}>
            Скачать лог
          </button>
        )}
      </div>
      {open && log !== null && (
        <ol className="log">
          {entries.length === 0 && <li className="menu-note">Раздач ещё не было.</li>}
          {[...entries].reverse().map((entry, k) => (
            <li key={k} className={entry.title === null ? 'log-note' : 'log-hand'}>
              {entry.title !== null && <h4>{entry.title}</h4>}
              {entry.lines.map((line, j) => (
                <p key={j}>{line}</p>
              ))}
            </li>
          ))}
        </ol>
      )}
      <p className="menu-note">До закрытия стола в логе ваши карты и те, что открыты на вскрытии или показаны; после закрытия — все карты.</p>
    </div>
  );
}

function ShowBar({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const panel = showPanel(view);
  const [picked, setPicked] = useState<string[]>([]);
  const handNo = view.hand?.handNo;
  useEffect(() => setPicked([]), [handNo]);
  if (panel === null) return null;
  return (
    <section className="actions actions-show" aria-label="Показать карты">
      <div className="discard-row">
        {panel.cards.map((card) => (
          <button
            key={card}
            type="button"
            className={`pick ${picked.includes(card) ? 'pick-on' : ''}`}
            aria-pressed={picked.includes(card)}
            onClick={() => setPicked(picked.includes(card) ? picked.filter((one) => one !== card) : [...picked, card])}
          >
            <Card card={card} size="sm" />
          </button>
        ))}
      </div>
      <div className="action-row action-row-2">
        <button className="btn" type="button" disabled={picked.length === 0} onClick={() => send({ type: 'show-cards', cards: picked })}>
          Показать выбранные
        </button>
        <button className="btn" type="button" onClick={() => send({ type: 'show-cards', cards: panel.cards })}>
          Показать карты
        </button>
      </div>
    </section>
  );
}

type CheckResult = { state: 'checking' } | { state: 'done'; headline: string; lines: string[]; keys: string } | { state: 'failed'; text: string };

function ClosedPanel({ view, ownKeys }: { view: TableView; ownKeys: () => KeyRing }) {
  const rows = tableChart(view);
  const date = new Date(view.closed?.at ?? Date.now()).toLocaleDateString('ru-RU');
  const text = summaryText(view, date);
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState<CheckResult>({ state: 'checking' });
  const reveal = `/api/tables/${view.tableId}/reveal`;
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const response = await fetch(reveal);
        const body = await response.text();
        // The verifier comes with the check only: the table page does not carry it.
        const { checkText } = await import('../verify/screen.js');
        const screen = await checkText(body);
        const mine = ownKeysCheck(JSON.parse(body), ownKeys());
        const keys =
          mine.mismatched.length > 0
            ? `Ваш ключ не совпал с опубликованным в раздачах: ${mine.mismatched.join(', ')}`
            : mine.matched > 0
              ? `Ваши ключи совпали с опубликованными: ${mine.matched}`
              : 'Ключей этого устройства в файле нет';
        if (!live) return;
        setCheck(
          screen.kind === 'error'
            ? { state: 'failed', text: screen.title }
            : { state: 'done', headline: screen.headline, lines: screen.lines, keys },
        );
      } catch {
        if (live) setCheck({ state: 'failed', text: 'Не удалось проверить файл раскрытия' });
      }
    })();
    return () => {
      live = false;
    };
    // Checked once, when the table closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);
  return (
    <section className="menu closed" aria-label="Итог игры">
      <h2>Итог игры</h2>
      {rows.length > 0 && <Chart rows={rows} />}
      <div className="menu-block">
        <h3>Итог текстом</h3>
        <textarea className="summary" readOnly value={text} rows={rows.length + 4} aria-label="Итог текстом" />
        <div className="panel-row">
          <button
            className="btn btn-main"
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(text).then(() => setCopied(true));
            }}
          >
            {copied ? 'Скопировано' : 'Скопировать итог'}
          </button>
        </div>
      </div>
      <div className="menu-block">
        <h3>Проверка раздач</h3>
        {check.state === 'checking' && <p className="menu-note">Проверяем раздачи…</p>}
        {check.state === 'failed' && <p className="check-bad">{check.text}</p>}
        {check.state === 'done' && (
          <>
            <p className="check-ok">{check.headline}</p>
            {check.lines.map((line) => (
              <p className="menu-note" key={line}>
                {line}
              </p>
            ))}
            <p className="menu-note">{check.keys}</p>
          </>
        )}
        <div className="panel-row">
          <a className="btn btn-quiet" href={reveal} download>
            Скачать файл раскрытия
          </a>
          <a className="btn btn-quiet" href="/verify" target="_blank" rel="noreferrer">
            Проверить на странице проверки
          </a>
        </div>
      </div>
    </section>
  );
}

const seenKey = (tableId: string): string => `bph:chat-seen:${tableId}`;

function loadSeen(tableId: string): number {
  try {
    return Number(localStorage.getItem(seenKey(tableId)) ?? 0) || 0;
  } catch {
    return 0;
  }
}

function saveSeen(tableId: string, seq: number): void {
  try {
    localStorage.setItem(seenKey(tableId), String(seq));
  } catch {
    // Storage may be off: the counter starts again next time.
  }
}

const clock = (at: number): string => new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

function ChatPanel({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  const [text, setText] = useState('');
  const list = useRef<HTMLOListElement | null>(null);
  const lines = chatLines(view, clock);
  const last = lines.at(-1)?.key ?? 0;
  useEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [last]);
  return (
    <section className="chat" aria-label="Чат">
      <ol className="chat-lines" ref={list}>
        {lines.length === 0 && <li className="menu-note">Сообщений пока нет.</li>}
        {lines.map((line) => (
          <li key={line.key} className={line.mine ? 'chat-mine' : undefined}>
            <span className="chat-time">{line.time}</span> <span className="chat-nick">{line.nick}</span> {line.text}
          </li>
        ))}
      </ol>
      {canChat(view) ? (
        <form
          className="chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim().length === 0) return;
            send({ type: 'chat', text });
            setText('');
          }}
        >
          <input value={text} maxLength={300} placeholder="Сообщение" aria-label="Сообщение" onChange={(event) => setText(event.target.value)} />
          <button className="btn" type="submit" disabled={text.trim().length === 0}>
            Отправить
          </button>
        </form>
      ) : (
        <p className="menu-note">Писать в чат могут те, кого хост посадил за стол.</p>
      )}
    </section>
  );
}
