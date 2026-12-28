import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { ApiError, joinTable, tableInfo, type TableInfo } from './api';
import { atStyle, Card, CardBack, handStyle, ribbonStyle, SuitShapes } from './Card';
import { DoorFelt } from '../home/DoorFelt';
import {
  boardShows,
  boardStep,
  gainBeside,
  handLines,
  lineClass,
  lineEm,
  lineText,
  plaqueWords,
  resultRows,
  runoutLines,
  runoutMs,
  stepMarks,
  stepWord,
  type BoardShow,
  type HandLine,
  type StepMark,
  tagBlock,
} from './showdown';
import { GamesField } from '../home/GamesField';
import '../home/door.css';
import { TableConnection, type ClientState } from './connection';
import {
  actionPanel,
  autoRunItTwice,
  awayNote,
  betPresets,
  betSize,
  isUrgent,
  bottomZone,
  BOARD_LAP,
  BOARD_SHIFT,
  boardRows,
  boardShape,
  canChat,
  cardFace,
  canReact,
  chatLines,
  chatPreview,
  crossedWarning,
  chatUnread,
  chips,
  choicePanel,
  clampRaise,
  discardPanel,
  errorText,
  gameTitle,
  canRabbit,
  compactSeats,
  rabbitRows,
  straddleSwitch,
  replayHands,
  replayHoldMs,
  replaySteps,
  type LogHandView,
  headerTitle,
  hostRequests,
  keyNotice,
  lastActions,
  liveReactions,
  logText,
  nextHandPlayers,
  nextHandSeconds,
  checkOutcome,
  keysVerdict,
  ownKeysCheck,
  parsePrefs,
  parseSession,
  plateLine,
  potParts,
  prefsKey,
  rebuyPanel,
  rebuyRequests,
  RUNOUT_STEP_MS,
  runoutPlan,
  runoutSeats,
  runoutStatus,
  RIT_WORDS,
  SOUND_WORDS,
  soundsFor,
  tableSounds,
  seatModels,
  seatPlaces,
  sessionKey,
  settingsChanges,
  settingsForm,
  settingsGameNote,
  settingsParts,
  paintOrder,
  type Layout,
  amount,
  chipsTitle,
  sumBlind,
  type Units,
  pickShowdown,
  shownShowdown,
  SHOWDOWN_SECONDS,
  settingsSaveable,
  showdownMarks,
  showBeside,
  showPanel,
  statusLine,
  summaryText,
  tableChart,
  timeBankButton,
  turnSecondsLeft,
  turnParts,
  turnShare,
  typeSetting,
  voteOptions,
  waitingForPlayers,
  type Prefs,
  type CheckLine,
  type RunoutSeat,
  type RunoutStep,
  type SoundMode,
  type Reaction,
  type SeatModel,
  type SeatShowdown,
  type Session,
  type SettingsForm,
  type SettingsNumber,
  type SettingsTexts,
  type Spot,
  type ZoneKind,
  raiseLabel,
  inBigBlinds,
  prefsText,
  canLeaveSeat,
  handsLine,
  platePills,
  PACE,
  dealDelay,
  isMyMove,
  paceSteps,
  squeeze,
  type PaceKind,
  type PaceStep,
  handLayout,
  handScale,
  plateWord,
  zoneCards,
  zoneStatus,
  type HandForm,
} from './state';
import type { KeyRing } from './protocol';
import { seenCheck, seenVerdict, type SeenCheck, type ShownHands } from './seen';
import { playSound, unlockSound } from './sound';
import { feedText, logFeed, type FeedIcon, type FeedRow, type Part } from './logfeed';
import { REACTIONS, type BombChanceGames, type ClientMessage, type LogEntryView, type TableView } from './types';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/cyrillic-500.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/manrope/cyrillic-700.css';
import '@fontsource/manrope/latin-800.css';
import '@fontsource/manrope/cyrillic-800.css';
import '@fontsource/playfair-display/latin-800.css';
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
      <main className="door door-join">
        <DoorFelt cards={null} />
        <h1 className="door-title">Такого стола нет</h1>
        <p className="door-lead">Проверьте ссылку: её присылает хост стола.</p>
      </main>
    );
  }

  return (
    <main className="door door-join">
      <DoorFelt cards={null} />
      <h1 className="door-title">Сесть за стол</h1>
      {info !== null && (
        <p className="door-lead">
          Блайнды {info.smallBlind}/{info.bigBlind}, закуп {info.buyIn}. За столом {info.players}.
        </p>
      )}
      <form className="door-sheet sheet-form" onSubmit={submit}>
        <div className="door-head">
          <h2>Стол {tableId}</h2>
          <p>Придумайте ник и пин-код. С ними же вы вернётесь с другого устройства.</p>
        </div>
        <div className="door-pair">
          <label className="door-field">
            <span>Ник</span>
            <input value={nick} onChange={(event) => setNick(event.target.value)} maxLength={20} autoComplete="nickname" required />
          </label>
          <label className="door-field">
            <span>Пин-код</span>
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
        <button className="btn btn-main door-go" type="submit" disabled={busy}>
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

type Sheet = 'none' | 'menu' | 'chat' | 'log' | 'replay' | 'closed' | 'key' | { seat: number };

type Send = (message: ClientMessage) => void;

/** How the player sees sums on the table (stage D7): his setting, for every table drawn on this screen. */
const UnitsContext = createContext<Units>('chips');

/** Sums as the player sees them: the text, and the chips as a hint over a sum in big blinds. */
function useSum(view: TableView) {
  const units = useContext(UnitsContext);
  const bigBlind = sumBlind(view);
  return {
    text: (value: number) => amount(value, bigBlind, units),
    title: (value: number) => (units === 'bb' ? chipsTitle(value) : undefined),
  };
}

function loadPrefs(): Prefs {
  try {
    return parsePrefs(localStorage.getItem(prefsKey));
  } catch {
    return parsePrefs(null);
  }
}

/**
 * The pace of the table (stage D3): the views from the server go through a queue of steps (paceSteps), each held its
 * least length; the queue never lags more than PACE.maxLag and lets my own buttons come within PACE.myTurn (squeeze).
 */
function usePaced(target: TableView | null, speed = 1, jump = false): { view: TableView | null; kind: PaceKind } {
  const [shown, setShown] = useState<{ view: TableView | null; kind: PaceKind }>({ view: target, kind: 'now' });
  const queue = useRef<PaceStep[]>([]);
  const tail = useRef<TableView | null>(target);
  const timer = useRef<number | null>(null);
  const due = useRef(0);
  const play = useRef<() => void>(() => undefined);
  const rate = useRef(speed);
  rate.current = speed;
  play.current = () => {
    timer.current = null;
    const step = queue.current.shift();
    if (step === undefined) return;
    setShown({ view: step.view, kind: step.kind });
    if (step.ms > 0 || queue.current.length > 0) {
      const ms = step.ms / rate.current;
      due.current = performance.now() + ms;
      timer.current = window.setTimeout(() => play.current(), ms);
    }
  };
  useEffect(() => {
    // The replayer going back, or to another hand: the step at once, nothing in between.
    if (target === null || jump) {
      queue.current = [];
      tail.current = target;
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setShown({ view: target, kind: 'now' });
      return;
    }
    if (target === tail.current) return;
    const left = timer.current === null ? 0 : Math.max(0, due.current - performance.now());
    const piled = queue.current.length > 0 || left > 0;
    queue.current.push(...paceSteps(tail.current, target));
    tail.current = target;
    const fit = squeeze([left, ...queue.current.map((step) => step.ms)], isMyMove(target), piled);
    queue.current.forEach((step, k) => (step.ms = fit[k + 1] ?? step.ms));
    if (timer.current !== null && (fit[0] ?? left) < left) {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => play.current(), fit[0]);
      due.current = performance.now() + (fit[0] ?? 0);
    }
    if (timer.current === null) play.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  return shown;
}

function TableScreen({ tableId, session, onSignedOut }: { tableId: string; session: Session; onSignedOut: () => void }) {
  // Safari: the table page neither scrolls, nor pulls like rubber, nor zooms on a quick second tap (table.css).
  useEffect(() => {
    document.documentElement.classList.add('table-page');
    return () => document.documentElement.classList.remove('table-page');
  }, []);
  const [state, setState] = useState<ClientState | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [sheet, setSheet] = useState<Sheet>('none');
  // The replayer: the hand it opens with; null is the last one played.
  const [replayHand, setReplayHand] = useState<number | null>(null);
  const openReplay = (handNo: number | null) => {
    setReplayHand(handNo);
    setSheet('replay');
  };
  const [raising, setRaising] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  // A rebuy asked for during a hand: it goes to the table when the hand ends or after a fold.
  const [queued, setQueued] = useState<number | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [seen, setSeen] = useState(() => loadSeen(tableId));
  const ended = useRef<{ handNo: number; at: number } | null>(null);
  const rabbitSeen = useRef<{ handNo: number; at: number } | null>(null);
  // Away: did I press it, or did the table put me there (two turns without an answer, or no key in time)?
  const pressedAway = useRef(0);
  const before = useRef<TableView | null>(null);
  const [awayBy, setAwayBy] = useState<'turns' | 'key' | null>(null);
  const connection = useRef<TableConnection | null>(null);

  // What the screen draws: the server's views at the pace of the table (stage D3).
  const paced = usePaced(state?.view ?? null);
  const view = paced.view;
  // When the hand ended, by this screen's clock: the countdown to the next one, and the show of an all-in run-out.
  if (view?.hand?.phase === 'complete' && ended.current?.handNo !== view.hand.handNo) ended.current = { handNo: view.hand.handNo, at: now };
  // Who came in the middle of it counts from the end itself, as the log has it. Who saw it is behind the table by the
  // steps before the end: the next hand does not wait for them (stage D10).
  const real = state?.ended != null && state.ended.handNo === view?.hand?.handNo ? state.ended : null;
  const from = ended.current !== null && ended.current.handNo === view?.hand?.handNo ? (real?.found === true ? real.at : ended.current.at) : null;
  const sinceEnd = from === null ? 0 : Math.max(0, now - from);
  const late = from === null || real === null ? 0 : Math.max(0, from - real.at);
  // When the rabbit's cards came: the next hand waits for them too (stage D7).
  if (view?.hand?.rabbit != null && rabbitSeen.current?.handNo !== view.hand.handNo) rabbitSeen.current = { handNo: view.hand.handNo, at: now };
  const sinceRabbit = rabbitSeen.current !== null && rabbitSeen.current.handNo === view?.hand?.handNo && view?.hand?.rabbit != null ? now - rabbitSeen.current.at : null;
  const plan = view === null ? null : runoutPlan(view.hand);
  const stepMs = view?.config.runoutStepMs ?? RUNOUT_STEP_MS;
  // The table waits a whole step after the last card; the screen begins to say who won a look later (stage D10).
  const showMs = plan === null ? 0 : plan.length * stepMs;
  const lookMs = plan === null || stepMs <= 0 ? 0 : runoutMs(plan.length, stepMs);
  const showStep = plan !== null ? Math.min(plan.length - 1, Math.floor(sinceEnd / Math.max(1, stepMs))) : -1;
  const showing = plan !== null && sinceEnd < lookMs;
  const zone: ZoneKind = view === null ? 'wait' : showing ? 'runout' : bottomZone(view);
  // Who won, a board at a time, over the pause after the hand and after the show of an all-in (stage D10).
  const boardAt = view === null || showing ? null : boardStep(view, sinceEnd - lookMs, Math.max(0, late - (showMs - lookMs)));
  const chatOpen = sheet === 'chat';
  const newest = view?.chat.at(-1)?.seq ?? 0;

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
    const timer = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (state?.error == null) return;
    const timer = window.setTimeout(() => connection.current?.clearError(), 4000);
    return () => window.clearTimeout(timer);
  }, [state?.error]);

  // An open chat is read; on a laptop the chat is always open.
  const laptop = useLaptop();
  useEffect(() => {
    if ((chatOpen || laptop) && newest > seen) {
      setSeen(newest);
      saveSeen(tableId, newest);
    }
  }, [chatOpen, laptop, newest, seen, tableId]);

  // My turn closes the chat, the menu and the log; the typed message stays.
  const myMove = zone === 'turn' || zone === 'discard' || zone === 'rit' || zone === 'choice';
  useEffect(() => {
    if (myMove) setSheet((open) => (open === 'chat' || open === 'menu' || open === 'log' || open === 'replay' || open === 'key' ? 'none' : open));
  }, [myMove]);

  // A new turn starts with the raise panel shut, a new hand with nothing picked.
  const turnKey = `${view?.hand?.handNo}:${view?.hand?.history.length}:${zone}`;
  useEffect(() => setRaising(false), [turnKey]);
  const handNo = view?.hand?.handNo ?? 0;
  useEffect(() => setPicked(null), [handNo, zone]);


  // The table closed: its summary opens by itself, once.
  const closed = view?.closed != null;
  useEffect(() => {
    if (closed) setSheet('closed');
  }, [closed]);

  const send: Send = (message) => {
    if (message.type === 'away') pressedAway.current = performance.now();
    connection.current?.send(message);
  };
  useEffect(() => {
    const was = before.current?.you?.away ?? null;
    const now = view?.you?.away ?? null;
    const byTable = was === false && now === true && performance.now() - pressedAway.current >= 10_000;
    if (was === false && now === true) setAwayBy(byTable ? (before.current?.attempt != null ? 'key' : 'turns') : null);
    else if (now !== true) setAwayBy(null);
    if (view !== null) {
      const names = tableSounds(before.current, view, { chatOpen: chatOpen || laptop, awayByTable: byTable });
      for (const one of soundsFor(names, prefs.sound)) playSound(one.name, one.volume);
    }
    before.current = view;
    // The sounds follow the view only; the mode and the chat are read as they are now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // Browsers sound only after a touch: the first one unlocks the audio.
  useEffect(() => {
    const unlock = () => unlockSound();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  // Ten seconds left on my turn: the warning, in every mode but silence.
  const myTurnSeconds = view !== null && zone === 'turn' && state !== null ? turnSecondsLeft(view, now - state.receivedAt) : null;
  const lastSeconds = useRef<number | null>(null);
  useEffect(() => {
    if (crossedWarning(lastSeconds.current, myTurnSeconds)) for (const one of soundsFor(['warn'], prefs.sound)) playSound(one.name, one.volume);
    lastSeconds.current = myTurnSeconds;
  }, [myTurnSeconds, prefs.sound]);

  // The show of a run-out: a card sound each street, the pot at its end.
  const lastStep = useRef(-1);
  const shownStep = plan === null ? -1 : showing ? showStep : plan.length;
  useEffect(() => {
    if (shownStep > lastStep.current && lastStep.current >= 0 && plan !== null) {
      const name = shownStep >= plan.length ? 'win' : 'street';
      for (const one of soundsFor([name], prefs.sound)) playSound(one.name, one.volume);
    }
    lastStep.current = shownStep;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownStep]);

  // The second board or run pays: the sound of the pot again, once a step. The first one's is the end of the hand itself.
  const lastBoard = useRef<{ handNo: number; at: number } | null>(null);
  useEffect(() => {
    const was = lastBoard.current;
    if (boardAt !== null && boardAt > 0 && was !== null && was.handNo === handNo && was.at < boardAt) for (const one of soundsFor(['win'], prefs.sound)) playSound(one.name, one.volume);
    if (boardAt !== null) lastBoard.current = { handNo, at: boardAt };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardAt, handNo]);

  // Run it twice by my setting: the answer goes by itself, once a hand.
  const answered = useRef(0);
  useEffect(() => {
    if (view === null || view.hand === null) return;
    const auto = autoRunItTwice(view, prefs.rit);
    if (auto !== null && answered.current !== view.hand.handNo) {
      answered.current = view.hand.handNo;
      connection.current?.send({ type: 'act', action: { type: 'run-it-twice', agree: auto } });
    }
  }, [view, prefs.rit]);
  // Leave seat pressed during a hand: it goes to the table when I am no longer dealt in.
  const [leaving, setLeaving] = useState(false);
  const seatedNow = view?.you?.seat != null;
  const leaveNow = view !== null && canLeaveSeat(view);
  useEffect(() => {
    if (!leaving) return;
    if (!seatedNow) setLeaving(false);
    else if (leaveNow) {
      connection.current?.send({ type: 'leave-seat' });
      setLeaving(false);
    }
  }, [leaving, seatedNow, leaveNow]);
  const leave = () => (leaveNow ? send({ type: 'leave-seat' }) : setLeaving(!leaving));
  const canRebuyNow = view !== null && rebuyPanel(view, 0) !== null;
  const asked = view?.you?.rebuyRequest ?? null;
  useEffect(() => {
    if (queued === null) return;
    if (asked !== null) setQueued(null);
    else if (canRebuyNow) {
      connection.current?.send({ type: 'rebuy', amount: queued });
      setQueued(null);
    }
  }, [queued, canRebuyNow, asked]);
  const setPref = (next: Prefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(prefsKey, prefsText(next));
    } catch {
      // Storage may be off: the choice lasts until the page reloads.
    }
  };

  useKeys(view, zone, raising, send, () => setRaising(true));
  useUnitsKey(() => setPref({ ...prefs, units: prefs.units === 'bb' ? 'chips' : 'bb' }));

  if (state?.link === 'replaced') {
    return (
      <main className="door door-join">
        <DoorFelt cards={null} />
        <h1 className="door-title">Стол открыт на другом устройстве</h1>
        <p className="door-lead">Здесь он закрыт. Чтобы играть отсюда, войдите снова с тем же ником и пин-кодом.</p>
        <button className="btn btn-main" type="button" onClick={onSignedOut}>
          Войти здесь
        </button>
      </main>
    );
  }

  const elapsed = state === null ? 0 : now - state.receivedAt;
  const unread = view === null || chatOpen || laptop ? 0 : chatUnread(view, seen);
  const mark = view?.hand != null && state !== null ? (state.marks[view.hand.handNo] ?? null) : null;
  const runout = showing && plan !== null && view !== null && state !== null ? { step: plan[showStep] as RunoutStep, seats: runoutSeats(view, showStep, state.equity), lines: runoutLines(view, showStep, state.equity) } : null;
  const toggle = (next: Sheet) => setSheet((open) => (open === next ? 'none' : next));

  return (
    <UnitsContext.Provider value={prefs.units}>
    <div
      className={`room felt-${prefs.felt} deck-${prefs.deck} face-${prefs.face}`}
      data-zone={zone}
      // The server's own hand and phase beside what the screen shows: the queue may show an older one (stage D3).
      data-server-hand={state?.view?.hand?.handNo ?? 0}
      data-server-phase={state?.view?.hand?.phase ?? 'none'}
    >
      <SuitShapes />
      <Header
        view={view}
        mark={mark}
        onMenu={() => toggle('menu')}
        onKey={() => toggle('key')}
        send={send}
        menuOpen={sheet === 'menu'}
        sound={prefs.sound}
        onSound={(sound) => setPref({ ...prefs, sound })}
      />
      <LaptopRail view={view} send={send} menuOpen={sheet === 'menu'} onMenu={() => toggle('menu')} leaving={leaving} onLeave={leave} />

      {state !== null && LINK_TEXT[state.link] !== undefined && (
        <p className="banner" role="status">
          {LINK_TEXT[state.link]}
        </p>
      )}

      {view !== null && state !== null && (
        <>
          <Felt
            pace={paced.kind}
            view={view}
            elapsed={elapsed}
            reactions={liveReactions(state.reactions, now)}
            canSit={view.you?.seat == null && view.you?.request == null && view.closed === null}
            onSit={(seat) => setSheet({ seat })}
            picking={zone === 'discard'}
            picked={picked}
            onPick={setPicked}
            runout={runout}
            step={boardAt}
          />
          <Zone
            view={view}
            zone={zone}
            elapsed={elapsed}
            sinceEnd={sinceEnd - showMs + late}
            step={boardAt}
            sinceRabbit={sinceRabbit}
            runoutStep={showStep}
            lines={runout?.lines ?? null}
            send={send}
            raising={raising}
            onRaise={setRaising}
            picked={picked}
            onPick={setPicked}
            unread={unread}
            onChat={() => toggle('chat')}
            onLog={() => toggle('log')}
            onClosed={() => setSheet('closed')}
            awayBy={awayBy}
          />
          <aside className="side-chat" aria-label="Чат">
            {/* A laptop: the reactions wait under one button, as on a phone; the lower right corner is for the turn. */}
            {/* The log: a button over the chat — no column of buttons stands at the right of a laptop's window. */}
            <button className="rb log-btn" type="button" aria-expanded={sheet === 'log'} onClick={() => toggle('log')}>
              <Icon d="M8 7h11M8 12h11M8 17h11M4.5 7h.01M4.5 12h.01M4.5 17h.01" />
              <span>Лог</span>
            </button>
            {canReact(view) && <ReactButton send={send} where="chat" />}
            <ChatPanel view={view} send={send} draft={draft} onDraft={setDraft} />
          </aside>
          {sheet === 'chat' && (
            <SheetBox title="Чат" kind="chat" note={statusLine(view)} onClose={() => setSheet('none')}>
              <ChatPanel view={view} send={send} draft={draft} onDraft={setDraft} />
            </SheetBox>
          )}
          {sheet === 'menu' && (
            <SheetBox title="Стол" kind="full" note={menuNote(view)} onClose={() => setSheet('none')}>
              <TableMenu
                view={view}
                send={send}
                prefs={prefs}
                onPrefs={setPref}
                queued={queued}
                onQueue={setQueued}
                onLog={() => setSheet('log')}
                onReplay={() => openReplay(null)}
                leaving={leaving}
                onLeave={leave}
              />
            </SheetBox>
          )}
          {sheet === 'log' && (
            <SheetBox title="Лог раздач" kind="full" className="sheet-log" onClose={() => setSheet('none')}>
              <LogBlock view={view} send={send} log={state.log} onReplay={openReplay} />
            </SheetBox>
          )}
          {sheet === 'replay' && (
            <SheetBox title="Реплеер" kind="full" className="sheet-replay" onClose={() => setSheet('none')}>
              <Replayer view={view} send={send} log={state.log} start={replayHand} />
            </SheetBox>
          )}
          {sheet === 'key' && (
            <SheetBox title="Проверка раздачи" kind="chat" onClose={() => setSheet('none')}>
              <KeyInfo view={view} mark={mark} wrong={state.wrong[view.hand?.handNo ?? 0] ?? null} />
            </SheetBox>
          )}
          {sheet === 'closed' && view.closed !== null && (
            <SheetBox title="Итог игры" kind="full" onClose={() => setSheet('none')}>
              <ClosedPanel view={view} ownKeys={() => connection.current?.ownKeys() ?? {}} shownHands={() => connection.current?.shownHands() ?? {}} onChecked={(found) => connection.current?.fileChecked(found)} />
            </SheetBox>
          )}
          {typeof sheet === 'object' && view.you?.seat == null && (
            <SheetBox title={`Место ${sheet.seat}`} kind="chat" onClose={() => setSheet('none')}>
              <SeatRequest
                view={view}
                seat={sheet.seat}
                onCancel={() => setSheet('none')}
                onSend={(message) => {
                  send(message);
                  setSheet('none');
                }}
              />
            </SheetBox>
          )}
        </>
      )}

      {state?.error != null && (
        <p className="toast" role="alert">
          {errorText(state.error.code)}
        </p>
      )}
      {/* A hand that is not as announced says so on the table while it is there, not only behind the shield (stage D8). */}
      {state !== null && view?.hand != null && view.closed === null && sheet === 'none' && state.wrong[view.hand.handNo] !== undefined && (
        <p className="hand-wrong" role="alert">
          {state.wrong[view.hand.handNo]}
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
    </UnitsContext.Provider>
  );
}

const LAPTOP_QUERY = '(min-width: 900px) and (min-height: 560px)';
/** A phone on its side, as table.css lays it out. */
const SIDE_QUERY = '(max-height: 512px) and (orientation: landscape)';

function useMedia(text: string): boolean {
  const [matches, setMatches] = useState(() => typeof window.matchMedia === 'function' && window.matchMedia(text).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(text);
    const change = () => setMatches(query.matches);
    change();
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, [text]);
  return matches;
}

function useLaptop(): boolean {
  return useMedia(LAPTOP_QUERY);
}

/** Which of the three layouts of the table the screen is in now. */
function useLayout(): Layout {
  const laptop = useMedia(LAPTOP_QUERY);
  const side = useMedia(SIDE_QUERY);
  return side ? 'side' : laptop ? 'laptop' : 'phone';
}

/** Laptop keys: F, C, R for Fold, Call or Check, Raise or Bet. Not while typing. */
function useKeys(view: TableView | null, zone: ZoneKind, raising: boolean, send: Send, openRaise: () => void) {
  const latest = useRef({ view, zone, raising, send, openRaise });
  latest.current = { view, zone, raising, send, openRaise };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const { view: v, zone: z, raising: r, send: s, openRaise: o } = latest.current;
      if (v === null || z !== 'turn' || r || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      const panel = actionPanel(v);
      if (panel === null) return;
      const key = event.key.toLowerCase();
      if (key === 'f' || key === 'а') s({ type: 'act', action: { type: 'fold' } });
      else if (key === 'c' || key === 'с') s({ type: 'act', action: { type: panel.canCheck ? 'check' : 'call' } });
      else if ((key === 'r' || key === 'к') && panel.raise !== null) o();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
}

/** Laptop key B (И in the Russian layout): sums in chips or in big blinds, as at PokerNow (stage D7). Not while typing. */
function useUnitsKey(flip: () => void) {
  const latest = useRef(flip);
  latest.current = flip;
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const key = event.key.toLowerCase();
      if (key !== 'b' && key !== 'и') return;
      event.preventDefault();
      latest.current();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, []);
}

function menuNote(view: TableView): string {
  const host = view.players.find((player) => player.host)?.nick;
  const parts = [view.hand !== null ? `раздача ${view.hand.handNo}` : `стол ${view.tableId}`, host !== undefined ? `хост ${host}` : null];
  return parts.filter(Boolean).join(' · ');
}

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

const KEY_WORDS: Record<string, string> = { included: 'Ключ в колоде', missing: 'Ключ не успел', replaced: 'Не ваш ключ', changed: 'Набор изменён', altered: 'Расхождение' };

function Header({
  view,
  mark,
  onMenu,
  onKey,
  send,
  menuOpen,
  sound,
  onSound,
}: {
  view: TableView | null;
  mark: string | null;
  onMenu: () => void;
  onKey: () => void;
  send: Send;
  menuOpen: boolean;
  sound: SoundMode;
  onSound: (sound: SoundMode) => void;
}) {
  const [soundOpen, setSoundOpen] = useState(false);
  const title = view === null ? null : headerTitle(view);
  // A new hand in another game: the name lights up in brass once, for 1.5 s.
  const shownGame = useRef<string | null>(null);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    const game = title?.game ?? null;
    if (game !== null && shownGame.current !== null && game !== shownGame.current) setFlash((n) => n + 1);
    if (game !== null) shownGame.current = game;
  }, [title?.game]);
  return (
    <header className="top">
      <div className="top-left">
        <button className="rb rb-icon only-phone" type="button" aria-label="Меню стола" aria-expanded={menuOpen} onClick={onMenu}>
          <Icon d="M4 7h16M4 12h16M4 17h16" />
        </button>
      </div>
      <div className="top-title">
        <div className="top-game" aria-label={title?.title}>
          {title === null ? (
            <span className="game-name">Blind Poker House</span>
          ) : title.game === null ? (
            <span className="game-name">{title.title}</span>
          ) : (
            <>
              <span key={flash} className={`game-name ${flash > 0 ? 'game-flash' : ''}`}>
                {title.game}
              </span>
              <span className="game-blinds">{title.blinds}</span>
              {title.bomb !== null && (
                <span className="game-icon" title={`Bomb Pot ${title.bomb}`} role="img" aria-label={`Bomb Pot ${title.bomb}`}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="10.5" cy="14" r="7" />
                    <path d="M15.5 9l2.5-2.5M18 6.5l1.5-1.5M20 7.5h1.5M18.5 3.5V2" />
                  </svg>
                </span>
              )}
              {title.double && (
                <span className="game-icon" title="Два борда" role="img" aria-label="Два борда">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="3" y="5" width="18" height="5" rx="1.5" />
                    <rect x="3" y="14" width="18" height="5" rx="1.5" />
                  </svg>
                </span>
              )}
            </>
          )}
        </div>
        {title?.next != null && <div className="top-next">{title.next}</div>}
      </div>
      <div className="top-right">
        {view !== null && (
          <button
            className={`rb shield shield-${mark ?? 'none'}`}
            type="button"
            // The words of the key: under the pointer here, and in the window the button opens.
            title={mark !== null ? KEY_WORDS[mark] : 'Проверка раздачи'}
            aria-label={`Проверка раздачи: ${keyNotice(mark as never) ?? 'ключа в этой раздаче нет'}`}
            onClick={onKey}
          >
            <Icon d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3zM9 12l2 2 4-4" />
          </button>
        )}
        <div className="sound-box">
          <button className="rb rb-icon" type="button" title={`Звук: ${SOUND_WORDS[sound].toLowerCase()}`} aria-label={`Звук: ${SOUND_WORDS[sound].toLowerCase()}`} aria-expanded={soundOpen} onClick={() => setSoundOpen(!soundOpen)}>
            <Icon d={SOUND_ICONS[sound]} />
          </button>
          {soundOpen && (
            <div className="sound-menu" role="menu">
              {(['all', 'quiet', 'important', 'off'] as SoundMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={sound === mode}
                  className={`opt ${sound === mode ? 'opt-current' : ''}`}
                  onClick={() => {
                    onSound(mode);
                    setSoundOpen(false);
                  }}
                >
                  <span className="rad" />
                  {SOUND_WORDS[mode]}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

const RAIL_ICONS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  leave: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  away: 'M9 6v12M15 6v12',
  back: 'M5 12l5-5M5 12l5 5M5 12h14',
};

/** The laptop's column at the top left, as at PokerNow: the table menu, Leave seat and Away, an icon over a word. */
function LaptopRail({
  view,
  send,
  menuOpen,
  onMenu,
  leaving,
  onLeave,
}: {
  view: TableView | null;
  send: Send;
  menuOpen: boolean;
  onMenu: () => void;
  leaving: boolean;
  onLeave: () => void;
}) {
  const you = view?.you ?? null;
  const seated = you?.seat != null && view?.closed === null;
  return (
    <nav className="rail-left only-laptop" aria-label="Стол">
      <button className="rail-btn" type="button" aria-expanded={menuOpen} onClick={onMenu}>
        <Icon d={RAIL_ICONS.menu} />
        <span>Меню</span>
      </button>
      {seated && (
        <button
          className={`rail-btn ${leaving ? 'rail-on' : ''}`}
          type="button"
          aria-pressed={leaving}
          title={leaving ? 'Выйду из-за стола после раздачи; нажмите ещё раз, чтобы остаться' : 'Выйти из-за стола: место освободится, стек сохранится'}
          onClick={onLeave}
        >
          <Icon d={RAIL_ICONS.leave} />
          <span>{leaving ? 'После раздачи' : 'Leave seat'}</span>
        </button>
      )}
      {seated && you !== null && (
        <button
          className={`rail-btn ${you.away ? 'rail-back' : ''}`}
          type="button"
          onClick={() => send(you.away ? { type: 'back' } : { type: 'away' })}
        >
          <Icon d={you.away ? RAIL_ICONS.back : RAIL_ICONS.away} />
          <span>{you.away ? 'Вернуться' : 'Away'}</span>
        </button>
      )}
    </nav>
  );
}

/** The speaker shows the mode: two waves, one wave, a bell, crossed out. */
const SOUND_ICONS: Record<SoundMode, string> = {
  all: 'M4 10v4h3l5 4V6L7 10H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11',
  quiet: 'M4 10v4h3l5 4V6L7 10H4zM16 9a4 4 0 0 1 0 6',
  important: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2zM10 20a2 2 0 0 0 4 0',
  off: 'M4 10v4h3l5 4V6L7 10H4zM16 9l5 6M21 9l-5 6',
};

function Icon({ d }: { d: string }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function AwayButton({ away, send, className }: { away: boolean; send: Send; className?: string }) {
  return away ? (
    <button className={`rb rb-back ${className ?? ''}`} type="button" onClick={() => send({ type: 'back' })}>
      Вернуться
    </button>
  ) : (
    <button className={`rb ${className ?? ''}`} type="button" onClick={() => send({ type: 'away' })}>
      <Icon d="M9 6v12M15 6v12" />
      Away
    </button>
  );
}

// ---------------------------------------------------------------------------
// The felt
// ---------------------------------------------------------------------------

function Felt({
  view,
  elapsed,
  reactions,
  canSit,
  onSit,
  picking,
  picked,
  onPick,
  runout,
  step = null,
  pace,
  replay = false,
}: {
  view: TableView;
  elapsed: number;
  reactions: Reaction[];
  canSit: boolean;
  onSit: (seat: number) => void;
  picking: boolean;
  picked: string | null;
  onPick: (card: string) => void;
  runout: { step: RunoutStep; seats: Record<number, RunoutSeat>; lines: Record<number, HandLine[]> } | null;
  /** The end of the hand a board at a time: which one now (stage D10). The replayer shows the whole picture. */
  step?: number | null;
  pace: PaceKind;
  /** The replayer's table (stage D4): the same drawing, its own name. */
  replay?: boolean;
}) {
  const layout = useLayout();
  // A player at the table sees the seats taken alone, on any screen (a phone since stage D9, a laptop since D11): six
  // on seats 1–6 sit round the whole table, not on its left half with three empty chairs at the right.
  const seats = seatPlaces(view, 'phone').map((place) => place.model);
  const phone = seatPlaces(view, 'phone').map((place) => place.spot);
  const laptop = seatPlaces(view, 'laptop').map((place) => place.spot);
  const side = seatPlaces(view, 'side').map((place) => place.spot);
  const hand = view.hand;
  // A laptop's seat is one block, the fan in the left part of a wide plate (stage D11); the plate keeps the room of the game.
  const form: HandForm = layout === 'laptop' ? 'tight' : 'wide';
  const fan = zoneCards(view);
  // A phone upright, six players and more: plates stand on both sides of my cards.
  const beside = layout === 'phone' && phone.some((spot) => spot.name === 'LL');
  const actions = hand === null ? {} : lastActions(hand);
  const show: BoardShow | null = step === null ? null : (boardShows(view)[step] ?? null);
  const marks: Record<number, SeatShowdown | StepMark> = step === null ? showdownMarks(view) : stepMarks(view, step);
  const share = turnShare(view, elapsed);
  const parts = turnParts(view, elapsed);
  const urgent = isUrgent(turnSecondsLeft(view, elapsed));
  const rows = hand === null ? [] : runout !== null ? runout.step.rows : boardRows(hand);
  // Two rows lie one over the other; the board of the showdown's step comes to the front (stage D11, 1).
  const shape = boardShape(rows, show !== null && !show.fold ? show.board : null);
  // Rabbit hunting: the cards that would have come lie in the empty places, dimmed (stage D5).
  const rabbit = hand === null || runout !== null ? [] : rabbitRows(hand);
  // The capsule holds the pot of the streets played; "всего" adds the bets on the felt (stage D10, 9).
  const pot = hand === null ? { pot: 0, total: null } : potParts(hand);
  const sum = useSum(view);
  const ref = useRef<HTMLElement>(null);
  // Board cards new since the last drawing turn over one after another; both boards together (stage D3).
  const drawn = useRef<{ handNo: number; counts: number[] } | null>(null);
  const firstNew = rows.map((row, r) => (drawn.current !== null && drawn.current.handNo === hand?.handNo ? (drawn.current.counts[r] ?? 0) : 0));
  useEffect(() => {
    drawn.current = { handNo: hand?.handNo ?? 0, counts: rows.map((row) => row.cards.length) };
  });
  // A seat that has just folded: its cards go to the middle and fade (PACE.fold), then they are gone.
  const folds = useRef<{ handNo: number; at: Map<number, number> }>({ handNo: 0, at: new Map() });
  const clockNow = performance.now();
  if (folds.current.handNo !== (hand?.handNo ?? 0)) {
    // Folds the screen finds already made (a reload, a new hand) are old: nothing slides.
    folds.current = { handNo: hand?.handNo ?? 0, at: new Map((hand?.seats ?? []).filter((seat) => seat.folded).map((seat) => [seat.seat, -Infinity])) };
  }
  for (const seat of hand?.seats ?? []) if (seat.folded && !folds.current.at.has(seat.seat)) folds.current.at.set(seat.seat, clockNow);
  // On a phone the seats stand as at a table of those who sit there: when somebody comes or goes, they slide over (stage D9).
  // Not by a transition: the seats are painted lowest first, and a seat put elsewhere in the page would jump.
  const stood = useRef<{ who: string; width: number; height: number; at: Map<string, [number, number]> } | null>(null);
  useLayoutEffect(() => {
    const table = ref.current;
    if (table === null || replay) return;
    const before = stood.current;
    const plates = [...table.querySelectorAll<HTMLElement>(':scope > .seat')];
    const at = new Map(plates.map((seat) => [seat.dataset.seat ?? '', [seat.offsetLeft, seat.offsetTop] as [number, number]]));
    const who = seats.map((seat) => seat.seat).join(' ');
    stood.current = { who, width: table.offsetWidth, height: table.offsetHeight, at };
    // A turned phone is another table, not somebody sitting down.
    if (layout === 'laptop' || before === null || before.who === who || before.width !== table.offsetWidth || before.height !== table.offsetHeight) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const seat of plates) {
      const from = before.at.get(seat.dataset.seat ?? '');
      const [x, y] = at.get(seat.dataset.seat ?? '') as [number, number];
      if (from === undefined || (from[0] === x && from[1] === y)) continue;
      seat.animate([{ transform: `translate(${from[0] - x}px, ${from[1] - y}px)` }, { transform: 'none' }], { duration: PACE.seats, easing: 'ease' });
    }
  });
  return (
    <section
      ref={ref}
      className={`table rows-${Math.max(1, rows.length)} pace-${pace}${replay ? ' table-replay' : ''}${show === null ? '' : ` won won-${show.board ?? 'gold'}`}`}
      aria-label={replay ? 'Реплей' : 'Стол'}
      data-hand={hand?.handNo ?? 0}
      data-phase={hand?.phase ?? 'none'}
      data-pace={pace}
      data-seats={seats.length}
    >
      <div className="rail">
        <div className="felt">
          <div className="imprint" aria-hidden="true">
            <span className="imprint-word">blind</span>
            <span className="imprint-num">110</span>
          </div>
        </div>
      </div>
      <div className="center">
        <div className="pot-slot">
          {show !== null ? (
            <Plaque key={`${hand?.handNo}-${step}`} show={show} sum={sum.text} />
          ) : (
            <div className={`pot ${pot.pot > 0 || pot.total !== null ? '' : 'pot-none'}`} title={sum.title(pot.pot)}>
              <span className="pot-word">POT</span>
              {sum.text(pot.pot)}
              {pot.total !== null && (
                <span className="pot-all" title={sum.title(pot.total)}>
                  всего <b>{sum.text(pot.total)}</b>
                </span>
              )}
            </div>
          )}
          {/* A bomb pot is said for the whole hand, not at its start alone. */}
          {hand !== null && hand.bombPot != null && <div className="bomb-mark">BOMB POT</div>}
        </div>
        {pace === 'bomb' && (
          <div className="bomb-word" aria-live="polite">
            BOMB POT
          </div>
        )}
        <div
          className={`boards ${rows.length > 1 ? `boards-two front-${shape.front}` : ''} ${shape.shared > 0 ? 'boards-run' : ''}`}
          style={{ '--lap': BOARD_LAP, '--shift': `${BOARD_SHIFT}px` } as CSSProperties}
        >
          {rows.map((row, r) => (
            <div className={`board ${show !== null && !show.fold && show.board !== null && show.board !== r ? 'board-off' : ''}`} key={r} aria-label={row.label === null ? 'Борд' : `Борд ${row.label}`}>
              {row.label !== null && <span className={`ix ix-${row.label}`}>{row.label}</span>}
              {[0, 1, 2, 3, 4].map((k) =>
                r === 1 && k < shape.shared ? (
                  // A second run: the cards both runs share stand once, in the first row.
                  <span key={k} className="slot slot-shared card-board2" />
                ) : row.cards[k] !== undefined ? (
                  <Card
                    key={`${hand?.handNo}-${k}-${row.cards[k]}`}
                    card={row.cards[k] as string}
                    size={rows.length > 1 ? 'board2' : 'board'}
                    className={`card-flip ${k < shape.shared ? 'card-shared' : ''} ${show === null || show.fold || ((show.board ?? r) !== r && k >= shape.shared) ? '' : show.lit.includes(row.cards[k] as string) ? 'card-up card-won' : 'card-dim'}`}
                    style={{ animationDelay: `${Math.max(0, k - (firstNew[r] ?? 0)) * PACE.flipStep}ms` }}
                  />
                ) : rabbit[r]?.[k - row.cards.length] !== undefined ? (
                  <Card
                    key={`rabbit-${hand?.handNo}-${k}`}
                    card={rabbit[r]?.[k - row.cards.length] as string}
                    size={rows.length > 1 ? 'board2' : 'board'}
                    className="card-flip card-rabbit"
                    style={{ animationDelay: `${(k - row.cards.length) * PACE.flipStep}ms` }}
                  />
                ) : (
                  <span
                    key={k}
                    className={`slot card-${rows.length > 1 ? 'board2' : 'board'} ${runout !== null && k < row.cards.length + (runout.step.coming[r] ?? 0) ? 'slot-next' : ''}`}
                  />
                ),
              )}
            </div>
          ))}
        </div>
      </div>
      {/* Lowest first: a higher plate covers the cards that peep up into it from the seat below. */}
      {paintOrder(layout === 'laptop' ? laptop : layout === 'side' ? side : phone, seats.length).map((k) => {
        const seat = seats[k] as SeatModel;
        return (
        <Seat
          key={seat.seat}
          view={view}
          model={seat}
          phone={phone[k] as Spot}
          laptop={laptop[k] as Spot}
          side={side[k] as Spot}
          form={form}
          fan={fan}
          beside={beside}
          action={actions[seat.seat]}
          mark={runout !== null ? undefined : marks[seat.seat]}
          show={show}
          runout={runout?.seats[seat.seat]}
          lines={runout !== null ? (runout.lines[seat.seat] ?? []) : handLines(view, seat.seat, step)}
          share={seat.toAct ? share : null}
          parts={seat.toAct ? parts : null}
          urgent={seat.toAct && urgent}
          reaction={reactions.find((reaction) => reaction.seat === seat.seat)?.emoji}
          canSit={canSit}
          onSit={onSit}
          picking={picking}
          picked={picked}
          onPick={onPick}
          pace={pace}
          foldingOut={(() => {
            const at = folds.current.at.get(seat.seat);
            return at !== undefined && clockNow - at < PACE.fold;
          })()}
        />
        );
      })}
    </section>
  );
}

function Seat({
  view,
  model,
  phone,
  laptop,
  side,
  form,
  fan,
  beside,
  action,
  mark,
  show,
  share,
  parts,
  urgent,
  runout,
  lines,
  reaction,
  canSit,
  onSit,
  picking,
  picked,
  onPick,
  pace,
  foldingOut,
}: {
  view: TableView;
  model: SeatModel;
  phone: Spot;
  laptop: Spot;
  side: Spot;
  /** The fan of this screen, and how many cards the plate keeps room for (stage D11). */
  form: HandForm;
  fan: number;
  /** Plates stand on both sides of my cards: my fan is narrower. */
  beside: boolean;
  pace: PaceKind;
  foldingOut: boolean;
  action: string | undefined;
  mark: SeatShowdown | StepMark | undefined;
  /** The board whose winner is on the table now; null: the whole picture. */
  show: BoardShow | null;
  share: number | null;
  parts: { added: number; turn: number } | null;
  urgent: boolean;
  runout: RunoutSeat | undefined;
  /** The names of its hand, a line for each board (stage D10). */
  lines: HandLine[];
  reaction: string | undefined;
  canSit: boolean;
  onSit: (seat: number) => void;
  picking: boolean;
  picked: string | null;
  onPick: (card: string) => void;
}) {
  const sum = useSum(view);
  const style = {
    '--px': `${phone.x}%`,
    '--py': `${phone.y}%`,
    '--lx': `${laptop.x}%`,
    '--ly': `${laptop.y}%`,
    '--sx': `${side.x}%`,
    '--sy': `${side.y}%`,
    // The same, without a unit: where the chips and cards of this seat go to the middle (stage D3).
    '--pxn': phone.x,
    '--pyn': phone.y,
    '--lxn': laptop.x,
    '--lyn': laptop.y,
    '--sxn': side.x,
    '--syn': side.y,
    // The height of my hand, in W of the board, for the hand's name above it (stage D6).
    ...(model.me && model.cards !== null ? { '--mine-h': handScale(model.cards.length, true, beside) * handLayout(model.cards.length, form).height } : {}),
    // A laptop: how wide the fan in the plate is, in W of its cards.
    '--fan-w': handLayout(fan, 'tight').width,
    // A phone: the block of my hand's names lies on the upper right of my plate — the nick gives it room (stage D11, 12).
    ...(model.me && lines.length > 1 ? { '--tags-em': tagBlock(lines)?.em ?? 0, '--tags-lab': `${tagBlock(lines)?.label ?? 0}px` } : {}),
  } as CSSProperties;
  const place = `seat side-${phone.side} lside-${laptop.side} sside-${side.side} ${phone.x < 50 ? 'ph-l' : 'ph-r'} ${laptop.x < 50 ? 'lp-l' : 'lp-r'} spot-${phone.name} sspot-${side.name} lspot-${laptop.name}`;
  if (model.empty) {
    return (
      <div className={`${place} seat-free`} style={style} data-seat={model.seat}>
        {canSit ? (
          <button className="free" type="button" aria-label={`Сесть на место ${model.seat}`} onClick={() => onSit(model.seat)}>
            <span className="free-num">{model.seat}</span>
            <span className="free-word only-laptop">Сесть</span>
          </button>
        ) : (
          <span className="free free-off">
            <span className="free-num">{model.seat}</span>
          </span>
        )}
      </div>
    );
  }
  const hand = view.hand;
  const complete = hand?.phase === 'complete';
  const { gained, coming, lift } = seatEnd(view, model, mark, show);
  const won = gained > 0;
  const off = model.folded || model.away || (!model.inHand && hand !== null && !complete);
  const plateClass = ['plate', off && 'plate-off', share !== null && 'plate-turn', won && 'plate-win', !model.connected && 'plate-gone'].filter(Boolean).join(' ');
  const mine = model.me && model.cards !== null;
  const say = model.bet === 0 && action !== undefined && action !== 'Fold' && !complete ? action : null;
  const pills = platePills(view, model.seat);
  const word = plateWord(model);
  const bet = action === 'Straddle' ? `Straddle ${sum.text(model.bet)}` : sum.text(model.bet);
  const gain = `+${sum.text(gained)}`;
  // While the boards are shown one by one, the stack has only what the shown ones paid.
  const stack = runout !== undefined ? runout.stack : model.stack - coming;
  return (
    <div className={`${place} ${model.me ? 'seat-me' : ''} ${runout?.percent != null ? 'seat-eq' : ''}`} style={style} data-seat={model.seat}>
      {mine && <MyCards view={view} model={model} lift={lift} picking={picking} picked={picked} onPick={onPick} form={form} beside={beside} />}
      {!model.me && model.cards !== null && <ShownHand cards={model.cards} lift={lift} form={form} />}
      {!model.me && model.cards === null && (model.backs > 0 || foldingOut) && (
        <div
          key={hand?.handNo}
          className={`backs hand hand-${Math.max(model.backs, 2)} ${model.backs === 0 ? 'backs-fold' : ''}`}
          style={handStyle(Math.max(model.backs, 2), false, form)}
        >
          {Array.from({ length: model.backs > 0 ? model.backs : 2 }, (_, k) => (
            <span key={k} className="at" style={atStyle(Math.max(model.backs, 2), k, form)}>
              <CardBack style={hand === null ? undefined : { animationDelay: `${dealDelay(hand, model.seat, k)}ms` }} />
            </span>
          ))}
        </div>
      )}
      {pace === 'bomb' && hand?.bombPot != null && model.inHand && (
        <span className="bet bet-ante" style={{ animationDelay: `${(hand.seats.findIndex((one) => one.seat === model.seat) ?? 0) * PACE.bombAnte}ms` }}>
          {sum.text(hand.bombPot)}
        </span>
      )}
      <div className={plateClass} style={won && complete ? ({ '--gain': gain.length } as CSSProperties) : undefined}>
        <b>
          {model.nick ?? ''}
          {/* Fold and Away: after the nick on a phone; a laptop has the word in the place of the fan. */}
          <span className="plate-state">{plateLine(model).slice((model.nick ?? '').length)}</span>
          {model.host && <span className="plate-host" title="Хост"> ★</span>}
        </b>
        <i title={sum.title(stack)}>
          {model.allIn && (runout !== undefined || !complete) ? 'All-in' : sum.text(stack)}
        </i>
        {parts !== null && (
          // Two colours: what was added to the turn at the left, the turn's own time right of it — it runs out first.
          <span className={`timebar ${urgent ? 'timebar-urgent' : ''}`}>
            <span className="time-added" style={{ width: `${Math.round(parts.added * 1000) / 10}%` }} />
            <span className="time-turn" style={{ width: `${Math.round(parts.turn * 1000) / 10}%` }} />
          </span>
        )}
        {word !== null && <span className="plate-word">{word}</span>}
      </div>
      {pills !== null && (
        <span className="pills only-laptop">
          {pills.rebuys !== null && (
            <span className="pill pill-rebuy" title="Докупы" aria-label={`Докупов: ${pills.rebuys}`}>
              {pills.rebuys}
            </span>
          )}
          <span className="pill pill-win" title="Выигранные раздачи" aria-label={`Выиграно раздач: ${pills.wins}`}>
            <svg className="pill-ic" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 3h12v5a6 6 0 0 1-12 0zM3 5h3v2.5A3 3 0 0 1 3 5zM18 5h3a3 3 0 0 1-3 2.5zM10.5 13.5h3V17h-3zM7 18h10v3H7z" />
            </svg>
            {pills.wins}
          </span>
        </span>
      )}
      <Ribbon lines={lines} style={ribbonStyle(model.cards?.length ?? 2, model.me, form, beside)} />
      {model.bet > 0 && (
        // The straddle's 2 BB say what they are until he acts (stage D5).
        <span className={`bet ${action === 'Straddle' ? 'bet-straddle' : ''} ${betSize(bet)}`} title={sum.title(model.bet)}>
          {bet}
        </span>
      )}
      {say !== null && <span className="say">{say}</span>}
      {won && complete && <span className={`gain ${gainBeside(sum.text(stack), gain) ? 'gain-low' : ''}`} title={sum.title(gained)}>{gain}</span>}
      {model.button && (
        <span className="dealer" aria-label="Баттон">
          D
        </span>
      )}
      {reaction !== undefined && (
        <span className="reaction" key={reaction} aria-label={`Реакция ${reaction}`}>
          {reaction}
        </span>
      )}
    </div>
  );
}

/**
 * What a seat shows at the end of a hand: the whole picture, or one board of it (stage D10). At a step the winner's cards
 * of that board stand out and every other open card is dim.
 */
function seatEnd(view: TableView, model: SeatModel, mark: SeatShowdown | StepMark | undefined, show: BoardShow | null) {
  const complete = view.hand?.phase === 'complete';
  const gained = mark?.gain ?? 0;
  const lit = mark?.lit ?? [];
  const lift = (card: string): string => {
    if (!complete || model.folded) return '';
    if (show !== null) return show.fold ? '' : lit.includes(card) ? 'card-up card-won' : 'card-dim';
    return gained === 0 ? '' : lit.includes(card) ? 'card-up' : 'card-dim';
  };
  return { gained, coming: mark !== undefined && 'coming' in mark ? mark.coming : 0, lift };
}

/** The names of a hand on the lower edge of its cards, a line for each board; in the show of an all-in with the percents. */
function Ribbon({ lines, style, className = '' }: { lines: HandLine[]; style: CSSProperties; className?: string }) {
  if (lines.length === 0) return null;
  // A phone draws them as one block: how wide its longest words are, and the room of its labels.
  const block = tagBlock(lines);
  return (
    <div className={`tags ${className}`} style={{ ...style, '--tags-em': block?.em ?? 0, '--tags-lab': `${block?.label ?? 0}px` } as CSSProperties}>
      {lines.map((line, k) => (
        <span key={k} className={`tag ${lineClass(line)}`} style={{ '--em': lineEm(line) } as CSSProperties} aria-label={lineText(line)}>
          {line.percent !== null ? (
            <span className={`pct ${line.board === null ? '' : `pct-b${line.board}`} ${line.leader ? 'pct-lead' : ''} ${line.words === null ? 'pct-only' : ''}`}>{line.percent}%</span>
          ) : (
            line.board !== null && (
              // "1 · " before the words; on a phone a label at the left of the row (stage D11, 12).
              <span className={`tag-ix tag-ix-${line.board}`}>
                {line.board + 1}
                <span className="tag-sep"> · </span>
              </span>
            )
          )}
          <span className="tag-words">{line.words}</span>
        </span>
      ))}
    </div>
  );
}

/** Who won the board shown now, with what and how much: over the boards, in the place of the pot (stage D10). */
function Plaque({ show, sum }: { show: BoardShow; sum: (value: number) => string }) {
  const words = plaqueWords(show, sum);
  const length = [words.label, words.who, words.words, words.sum].reduce((all, part) => all + (part === null ? 0 : part.length + 3), 0);
  return (
    <div className="plaque-slot" role="status">
      <div className={`plaque ${words.sum === null ? 'plaque-sums' : ''}`} style={{ '--len': length } as CSSProperties}>
        <span className="plaque-who">
          {words.label !== null && `${words.label} · `}
          {words.who}
        </span>
        {words.words !== null && <span className="plaque-words">{words.words}</span>}
        {words.sum !== null && <span className="plaque-sum">{words.sum}</span>}
      </div>
    </div>
  );
}

/** Another player's open hand: peeking from the top of the plate, as their backs did. */
function ShownHand({ cards, lift, form }: { cards: string[]; lift: (card: string) => string; form: HandForm }) {
  return (
    <div className={`shown hand hand-${cards.length}`} style={handStyle(cards.length, false, form)}>
      {cards.map((card, k) => (
        <span key={card} className="at" style={atStyle(cards.length, k, form)}>
          <Card card={card} size="hand" className={lift(card)} />
        </span>
      ))}
    </div>
  );
}

/** My cards: on the felt above my plate; with the phone on its side, at the top of the right column. */
function MyCards({
  view,
  model,
  lift,
  picking,
  picked,
  onPick,
  form = 'wide',
  beside = false,
}: {
  view: TableView;
  model: SeatModel;
  lift: (card: string) => string;
  picking: boolean;
  picked: string | null;
  onPick: (card: string) => void;
  form?: HandForm;
  beside?: boolean;
}) {
  const cards = model.cards ?? [];
  const thrownCard = view.hand?.seats.find((seat) => seat.seat === model.seat)?.thrown ?? null;
  return (
    <div className={`mine hand hand-${cards.length} mine-${cards.length} ${model.folded ? 'mine-folded' : ''}`} style={handStyle(cards.length, true, form, beside)} aria-label="Ваши карты">
      {cards.map((card, k) => {
        const chosen = picking && picked === card;
        const face = (
          <Card
            card={card}
            size="hand"
            className={[lift(card), thrownCard === card && 'card-thrown', chosen && 'card-picked'].filter(Boolean).join(' ')}
            style={view.hand === null ? undefined : { animationDelay: `${dealDelay(view.hand, model.seat, k)}ms` }}
          />
        );
        return picking ? (
          <button key={card} type="button" className="pick at" style={atStyle(cards.length, k, form)} aria-pressed={chosen} onClick={() => onPick(card)}>
            {chosen && <span className="tag tag-discard">DISCARD</span>}
            {face}
          </button>
        ) : (
          <span key={card} className="pick at" style={atStyle(cards.length, k, form)}>
            {face}
          </span>
        );
      })}
    </div>
  );
}

/** The right column of a phone on its side: my cards and my hand's name over the zone. */
function SideCards({
  view,
  picking,
  picked,
  onPick,
  cards,
  lines,
  step,
}: {
  view: TableView;
  picking: boolean;
  picked: string | null;
  onPick: (card: string) => void;
  cards: boolean;
  /** The board whose winner is shown now (stage D10). */
  step: number | null;
  /** During the show of an all-in run-out: the names of the hands as they stand at this step, not as they end. */
  lines: Record<number, HandLine[]> | null;
}) {
  const me = seatModels(view).find((seat) => seat.me && seat.cards !== null);
  if (me === undefined) return <div className="side-mine side-empty" />;
  const show = lines !== null || step === null ? null : (boardShows(view)[step] ?? null);
  const mark = lines !== null ? undefined : (step === null ? showdownMarks(view) : stepMarks(view, step))[me.seat];
  const { lift } = seatEnd(view, me, mark, show);
  const names = <Ribbon lines={lines !== null ? (lines[me.seat] ?? []) : handLines(view, me.seat, step)} style={ribbonStyle(me.cards?.length ?? 2, true)} className="side-tags" />;
  return (
    <div className="side-mine">
      {cards ? (
        <div className="side-hand">
          <MyCards view={view} model={me} lift={lift} picking={picking} picked={picked} onPick={onPick} />
          {names}
        </div>
      ) : (
        names
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The bottom zone: one height, one place, the content changes
// ---------------------------------------------------------------------------

function Zone({
  view,
  zone,
  elapsed,
  sinceEnd,
  sinceRabbit,
  send,
  raising,
  onRaise,
  picked,
  onPick,
  unread,
  onChat,
  onLog,
  onClosed,
  awayBy,
  runoutStep,
  lines,
  step,
}: {
  view: TableView;
  zone: ZoneKind;
  elapsed: number;
  sinceEnd: number;
  sinceRabbit: number | null;
  runoutStep: number;
  lines: Record<number, HandLine[]> | null;
  step: number | null;
  send: Send;
  awayBy: 'turns' | 'key' | null;
  raising: boolean;
  onRaise: (open: boolean) => void;
  picked: string | null;
  onPick: (card: string) => void;
  unread: number;
  onChat: () => void;
  onLog: () => void;
  onClosed: () => void;
}) {
  const you = view.you;
  const preview = chatPreview(view);
  // The panel for showing cards holds my cards itself: on the side the column keeps only the hand's name.
  const sideCards = <SideCards view={view} picking={zone === 'discard'} picked={picked} onPick={onPick} cards={zone !== 'show'} lines={lines} step={step} />;
  const bottom = (
    <div className="zone-foot">
      <button className="rb chat-line" type="button" aria-label={unread > 0 ? `Чат: новых сообщений ${unread}` : 'Чат'} onClick={onChat}>
        <Icon d="M5 5h14v10H10l-4 4v-4H5z" />
        <span className="chat-peek">
          {preview.length === 0 ? (
            <span className="peek-line">Чат</span>
          ) : (
            preview.map((line) => (
              <span key={line.key} className={`peek-line ${line.old ? 'peek-old' : ''}`}>
                <b>{line.nick}</b> {line.text}
              </span>
            ))
          )}
        </span>
        {unread > 0 && <span className="unread">{unread}</span>}
      </button>
      {/* On a phone the reactions wait under a button: the row they took is the cards' and the stacks' (18:03). */}
      {canReact(view) && (zone === 'wait' || zone === 'runout') && <ReactButton send={send} />}
      {you?.seat != null && view.closed === null && zone !== 'away' && <AwayButton away={you.away} send={send} className="zone-away" />}
    </div>
  );
  if (zone === 'turn' && raising) {
    return (
      <footer className="zone zone-whole zone-raise" aria-label="Ставка">
        {sideCards}
        <RaisePanel view={view} send={send} onBack={() => onRaise(false)} />
      </footer>
    );
  }
  if (zone === 'choice') {
    return (
      <footer className="zone zone-whole zone-choice" aria-label="Выбор игры">
        {sideCards}
        <ChoicePanel view={view} send={send} elapsed={elapsed} />
      </footer>
    );
  }
  if (zone === 'runout') {
    const status = runoutStatus(view, runoutStep);
    return (
      <footer className="zone zone-runout" aria-label="Олл-ин">
        {sideCards}
        <StatusRow text={status.text} right={status.right} />
        {canReact(view) ? <Reactions send={send} className="reacts-zone" /> : <div className="acts acts-empty" />}
        {bottom}
      </footer>
    );
  }
  if (zone === 'result') {
    return (
      <footer className="zone zone-result" aria-label="Итог раздачи">
        {sideCards}
        <ResultBox view={view} sinceEnd={sinceEnd} sinceRabbit={sinceRabbit} step={step} send={send} />
        {bottom}
      </footer>
    );
  }
  return (
    <footer className={`zone zone-k-${zone}`} aria-label="Действия">
        {sideCards}
      <ZoneBody view={view} zone={zone} elapsed={elapsed} sinceEnd={sinceEnd} sinceRabbit={sinceRabbit} step={step} send={send} onRaise={() => onRaise(true)} picked={picked} onClosed={onClosed} awayBy={awayBy} />
      {bottom}
    </footer>
  );
}

function StatusRow({ text, seconds, hot, right, sub }: { text: string; seconds?: number | null; hot?: boolean; right?: ReactNode; sub?: string | null }) {
  // Nothing to say (a phone while another player acts): the strip keeps its room, empty.
  if (text === '' && right == null) return <div className="status-row" role="status" />;
  // My own clock in its last ten seconds turns red.
  const urgent = hot === true && isUrgent(seconds ?? null);
  return (
    <div className="status-row" role="status">
      <div className={`status ${hot ? 'status-hot' : ''} ${urgent ? 'status-urgent' : ''} ${sub ? 'status-two' : ''}`}>
        <span className="dot" />
        {sub ? (
          <span className="status-lines">
            <span className="status-text">{text}</span>
            <span className="status-sub">{sub}</span>
          </span>
        ) : (
          <span className="status-text">{text}</span>
        )}
        {seconds != null && <span className="status-sec">{seconds} с</span>}
      </div>
      {right !== undefined && right !== null && <div className="status-right">{right}</div>}
    </div>
  );
}

function ZoneBody({
  view,
  zone,
  elapsed,
  sinceEnd,
  sinceRabbit,
  step,
  send,
  onRaise,
  picked,
  onClosed,
  awayBy,
}: {
  view: TableView;
  zone: ZoneKind;
  elapsed: number;
  sinceEnd: number;
  sinceRabbit: number | null;
  step: number | null;
  send: Send;
  onRaise: () => void;
  picked: string | null;
  onClosed: () => void;
  awayBy: 'turns' | 'key' | null;
}) {
  const seconds = turnSecondsLeft(view, elapsed);
  const sum = useSum(view);
  const act = (action: ClientMessage & { type: 'act' }) => send(action);
  switch (zone) {
    case 'turn': {
      const panel = actionPanel(view);
      const time = timeBankButton(view);
      if (panel === null) return null;
      return (
        <>
          <StatusRow
            text="Ваш ход"
            hot
            seconds={seconds}
            right={
              time !== null && (
                <button className="rb rb-line" type="button" onClick={() => send({ type: 'buy-time' })}>
                  {time.label}
                </button>
              )
            }
          />
          <div className={`acts acts-${panel.raise === null ? 2 : 3}`}>
            <button className="act act-fold" type="button" onClick={() => act({ type: 'act', action: { type: 'fold' } })}>
              Fold
              <span className="key only-laptop">F</span>
            </button>
            {panel.canCheck ? (
              <button className="act act-call" type="button" onClick={() => act({ type: 'act', action: { type: 'check' } })}>
                Check
                <span className="key only-laptop">C</span>
              </button>
            ) : (
              <button className="act act-call" type="button" title={sum.title(panel.call)} onClick={() => act({ type: 'act', action: { type: 'call' } })}>
                {panel.callAllIn ? `All-in ${sum.text(panel.call)}` : `Call ${sum.text(panel.call)}`}
                <span className="key only-laptop">C</span>
              </button>
            )}
            {panel.raise !== null && (
              <button className="act act-main" type="button" onClick={onRaise}>
                {panel.raise.word}
                <span className="key only-laptop">R</span>
              </button>
            )}
          </div>
        </>
      );
    }
    case 'discard': {
      return (
        <>
          <StatusRow text="Сбросьте карту" hot seconds={seconds} right="иначе уйдёт третья карта" />
          <div className="acts acts-1">
            <button
              className="act act-main"
              type="button"
              disabled={picked === null}
              onClick={() => picked !== null && act({ type: 'act', action: { type: 'discard', card: picked } })}
            >
              {picked === null ? 'Выберите карту на столе' : <>Discard <CardWord card={picked} /></>}
            </button>
          </div>
        </>
      );
    }
    case 'rit':
      return (
        <>
          <StatusRow text="Run it twice?" hot seconds={seconds} />
          <div className="acts acts-2">
            <button className="act act-quiet" type="button" onClick={() => act({ type: 'act', action: { type: 'run-it-twice', agree: false } })}>
              Run once
            </button>
            <button className="act act-main" type="button" onClick={() => act({ type: 'act', action: { type: 'run-it-twice', agree: true } })}>
              Run twice
            </button>
          </div>
        </>
      );
    case 'away':
      return (
        <>
          <StatusRow text="Вы в Away" hot sub={awayNote(awayBy)} />
          <div className="acts acts-1 acts-beside">
            <button className="act act-main" type="button" onClick={() => send({ type: 'back' })}>
              Вернуться
            </button>
            <ShowBeside view={view} send={send} />
          </div>
        </>
      );
    case 'rebuy':
      return <RebuyPanel view={view} send={send} elapsed={elapsed} />;
    case 'requests':
      return <RequestPanel view={view} send={send} />;
    case 'show':
      return <ShowPanel view={view} send={send} sinceEnd={sinceEnd} sinceRabbit={sinceRabbit} step={step} />;
    case 'closed':
      return (
        <>
          <StatusRow text={statusLine(view)} />
          <div className="acts acts-1">
            <button className="act act-call" type="button" onClick={onClosed}>
              Итог игры
            </button>
          </div>
        </>
      );
    default:
      return <WaitPanel view={view} send={send} seconds={seconds} />;
  }
}

function CardWord({ card }: { card: string }) {
  const rank = card.charAt(0) === 'T' ? '10' : card.charAt(0);
  const suit = ({ c: 'clubs', d: 'diamonds', h: 'hearts', s: 'spades' } as Record<string, string>)[card.charAt(1)] ?? 'spades';
  return (
    <span className="card-word">
      {rank}
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#suit-${suit}`} />
      </svg>
    </span>
  );
}

function WaitPanel({ view, send, seconds }: { view: TableView; send: Send; seconds: number | null }) {
  const you = view.you;
  const hand = view.hand;
  const someoneActs = hand !== null && hand.phase === 'betting' && hand.toAct !== null;
  // A phone does not write whose turn it is: the white plate says it (stage D11, 10).
  const status = zoneStatus(view, useLayout());
  const buttons: ReactNode[] = [];
  if (you?.host === true && !view.running && view.closed === null) {
    buttons.push(
      <button key="start" className="act act-main" type="button" onClick={() => send({ type: 'start' })}>
        Начать игру
      </button>,
    );
  }
  if (you?.host === true && view.paused) {
    buttons.push(
      <button key="resume" className="act act-main" type="button" onClick={() => send({ type: 'resume' })}>
        Снять паузу
      </button>,
    );
  }
  return (
    <>
      <StatusRow text={status.text} seconds={someoneActs && status.clock ? seconds : null} />
      {buttons.length > 0 ? (
        <div className={`acts acts-${buttons.length}`}>{buttons}</div>
      ) : canReact(view) ? (
        <Reactions send={send} className="reacts-zone" />
      ) : (
        <div className="acts acts-empty" />
      )}
    </>
  );
}

function Reactions({ send, className = '', onSent }: { send: Send; className?: string; onSent?: () => void }) {
  return (
    <div className={`reacts ${className}`} aria-label="Реакции">
      {REACTIONS.map((emoji) => (
        <button
          key={emoji}
          className="react"
          type="button"
          aria-label={`Реакция ${emoji}`}
          onClick={() => {
            send({ type: 'react', emoji });
            onSent?.();
          }}
        >
          {emoji}
        </button>
      ))}
    </div>
  );
}

/**
 * The button for the quick reactions: on a phone they open over the bottom zone, on a laptop in the chat's upper line;
 * they close once one is sent.
 */
function ReactButton({ send, where = 'phone' }: { send: Send; where?: 'phone' | 'chat' }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setOpen(false), 6000);
    return () => window.clearTimeout(timer);
  }, [open]);
  return (
    <div className={where === 'chat' ? 'react-box react-side' : 'react-box only-phone'}>
      <button className={`rb rb-icon react-toggle ${open ? 'react-toggle-on' : ''}`} type="button" aria-label="Реакции" aria-expanded={open} onClick={() => setOpen(!open)}>
        😊
      </button>
      {open && (
        <div className="react-pop">
          <Reactions send={send} onSent={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

function RaisePanel({ view, send, onBack }: { view: TableView; send: Send; onBack: () => void }) {
  const panel = actionPanel(view);
  const presets = useMemo(() => betPresets(view), [view]);
  const sum = useSum(view);
  const [amount, setAmount] = useState(panel?.raise?.min ?? 0);
  const [typed, setTyped] = useState<string | null>(null);
  const legal = view.hand?.legal ?? null;
  if (panel === null || panel.raise === null || legal === null) return null;
  const to = clampRaise(amount, legal);
  const step = Math.max(1, view.config.bigBlind);
  const span = Math.max(1, panel.raise.max - panel.raise.min);
  const confirm = () => send({ type: 'act', action: { type: 'raise', to } });
  const label = raiseLabel(panel.raise, to, sum.text);
  return (
    <form
      className="raise"
      onSubmit={(event) => {
        event.preventDefault();
        confirm();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onBack();
      }}
    >
      <div className="presets">
        {presets.map((preset) => (
          <button
            key={preset.label}
            className={`pre ${preset.to === to ? 'pre-on' : ''}`}
            type="button"
            onClick={() => {
              setAmount(preset.to);
              setTyped(null);
            }}
          >
            {preset.label}
            <b title={sum.title(preset.to)}>{sum.text(preset.to)}</b>
          </button>
        ))}
      </div>
      <div className="slider-row">
        <button className="rb rb-icon" type="button" aria-label="Меньше" onClick={() => (setAmount(Math.max(panel.raise!.min, to - step)), setTyped(null))}>
          −
        </button>
        <input
          className="slider"
          type="range"
          min={panel.raise.min}
          max={panel.raise.max}
          step={1}
          value={to}
          aria-label="Размер ставки"
          style={{ '--fill': `${((to - panel.raise.min) / span) * 100}%` } as CSSProperties}
          onChange={(event) => {
            setAmount(Number(event.target.value));
            setTyped(null);
          }}
        />
        <button className="rb rb-icon" type="button" aria-label="Больше" onClick={() => (setAmount(Math.min(panel.raise!.max, to + step)), setTyped(null))}>
          +
        </button>
        <label className="amount-box">
          <input
            className="amount"
            inputMode="numeric"
            value={typed ?? String(to)}
            aria-label="Ставка, фишек"
            onChange={(event) => {
              setTyped(event.target.value);
              const value = Number(event.target.value.replace(/\s/g, ''));
              if (Number.isFinite(value) && value > 0) setAmount(value);
            }}
            onBlur={() => setTyped(null)}
          />
          <span className="amount-bb">{inBigBlinds(to, view.config.bigBlind)}</span>
        </label>
      </div>
      <div className="raise-row">
        <button className="act act-quiet act-back" type="button" onClick={onBack}>
          Назад
        </button>
        <button className="act act-main" type="submit">
          {label}
        </button>
      </div>
    </form>
  );
}

function ChoicePanel({ view, send, elapsed }: { view: TableView; send: Send; elapsed: number }) {
  const panel = choicePanel(view);
  if (panel === null || view.choosing === null) return null;
  const left = Math.max(0, Math.ceil((view.choosing.deadline - view.serverTime - elapsed) / 1000));
  return (
    <>
      <StatusRow text="Ваш выбор игры" hot seconds={left} right={`иначе снова ${panel.fallback}`} />
      <div className="games-pick">
        {panel.options.map((option) => (
          <button key={option.game} className="gm" type="button" onClick={() => send({ type: 'choose-game', game: option.game })}>
            {option.name}
            {option.game.endsWith('-double') && view.config.bombPot.enabled && <small>Bomb Pot</small>}
          </button>
        ))}
        <ShowBeside view={view} send={send} className="gm gm-show" />
      </div>
    </>
  );
}

function RebuyPanel({ view, send, elapsed }: { view: TableView; send: Send; elapsed: number }) {
  const panel = rebuyPanel(view, elapsed);
  const [amount, setAmount] = useState('');
  if (panel === null) return null;
  const other = Number(amount.replace(/\s/g, ''));
  const valid = Number.isSafeInteger(other) && other > 0;
  return (
    <>
      <StatusRow
        text={panel.secondsLeft !== null ? 'Докуп' : 'Фишки кончились'}
        hot={panel.secondsLeft !== null}
        seconds={panel.secondsLeft}
        right={panel.limit !== null ? `больше ${chips(panel.limit)} — через хоста` : 'докуп — через хоста'}
      />
      <form
        className="acts acts-rebuy"
        onSubmit={(event) => {
          event.preventDefault();
          if (valid) send({ type: 'rebuy', amount: other });
        }}
      >
        <button className="act act-main" type="button" onClick={() => send({ type: 'rebuy', amount: panel.quick })}>
          Rebuy {chips(panel.quick)}
        </button>
        <input className="other" inputMode="numeric" placeholder="другая сумма" aria-label="Другая сумма" value={amount} onChange={(event) => setAmount(event.target.value)} />
        {valid && (
          <button className="act act-call act-small" type="submit">
            OK
          </button>
        )}
        <ShowBeside view={view} send={send} />
      </form>
    </>
  );
}

function RequestPanel({ view, send }: { view: TableView; send: Send }) {
  const seats = hostRequests(view);
  const rebuys = rebuyRequests(view);
  const total = seats.length + rebuys.length;
  const rebuy = rebuys[0];
  const seat = seats[0];
  const back = seat !== undefined && view.players.find((one) => one.playerId === seat.playerId)?.left === true;
  const text =
    rebuy !== undefined
      ? `${rebuy.nick} просит докуп ${chips(rebuy.amount)}`
      : seat !== undefined
        ? back
          ? `${seat.nick} просит вернуться на место ${seat.seat} со стеком ${chips(seat.buyIn)}`
          : `${seat.nick} просит место ${seat.seat}, закуп ${chips(seat.buyIn)}`
        : '';
  return (
    <>
      <StatusRow text={text} hot right={total > 1 ? `ещё ${total - 1}` : undefined} />
      <div className="acts acts-2 acts-beside">
        <button
          className="act act-quiet"
          type="button"
          onClick={() => send(rebuy !== undefined ? { type: 'decline-rebuy', playerId: rebuy.playerId } : { type: 'decline', playerId: seat?.playerId ?? '' })}
        >
          Отказать
        </button>
        <button
          className="act act-main"
          type="button"
          onClick={() => send(rebuy !== undefined ? { type: 'approve-rebuy', playerId: rebuy.playerId } : { type: 'approve', playerId: seat?.playerId ?? '' })}
        >
          {rebuy !== undefined ? 'Подтвердить' : 'Посадить'}
        </button>
        <ShowBeside view={view} send={send} />
      </div>
    </>
  );
}

function nextLine(view: TableView, sinceEnd: number, sinceRabbit: number | null, step: number | null): { text: string; seconds: number | null; game: string | null } {
  const stalled = waitingForPlayers(view);
  if (stalled !== null) return { text: stalled, seconds: null, game: null };
  const seconds = view.attempt !== null ? null : nextHandSeconds(view, sinceEnd, sinceRabbit);
  const next = headerTitle(view).next;
  const word = stepWord(view, step);
  return {
    // "Борд 1 из 2 · " takes the room of the long words.
    text: view.attempt !== null ? 'Сдаём следующую раздачу' : word !== '' ? `${word}далее` : 'Следующая раздача',
    seconds,
    game: next === null ? null : next.replace(/^дальше /, ''),
  };
}

function ShowPanel({ view, send, sinceEnd, sinceRabbit, step }: { view: TableView; send: Send; sinceEnd: number; sinceRabbit: number | null; step: number | null }) {
  const panel = showPanel(view);
  const [picked, setPicked] = useState<string[]>([]);
  const handNo = view.hand?.handNo;
  useEffect(() => setPicked([]), [handNo]);
  if (panel === null) return null;
  const line = nextLine(view, sinceEnd, sinceRabbit, step);
  const some = picked.length > 0 && picked.length < panel.cards.length;
  return (
    <>
      <StatusRow text={line.text} seconds={line.seconds} right={line.game} />
      <div className="acts acts-show">
        <div className={`show-cards ${panel.cards.length > 3 ? 'show-many' : ''}`}>
          {panel.cards.map((card) => (
            <button
              key={card}
              type="button"
              className={`pick ${picked.includes(card) ? 'pick-on' : picked.length > 0 ? 'pick-off' : ''}`}
              aria-pressed={picked.includes(card)}
              onClick={() => setPicked(picked.includes(card) ? picked.filter((one) => one !== card) : [...picked, card])}
            >
              <Card card={card} size="pick" />
            </button>
          ))}
        </div>
        <button className="act act-call" type="button" onClick={() => send({ type: 'show-cards', cards: some ? picked : panel.cards })}>
          {some ? `Show ${picked.length} card${picked.length > 1 ? 's' : ''}` : 'Show cards'}
        </button>
        {canRabbit(view) && <RabbitButton send={send} />}
      </div>
    </>
  );
}

/** All my cards at once, when the zone holds something else of mine to do: a narrow button beside it (stage D9). */
function ShowBeside({ view, send, className = 'act act-call act-beside' }: { view: TableView; send: Send; className?: string }) {
  const panel = showBeside(view);
  if (panel === null) return null;
  return (
    <button className={className} type="button" onClick={() => send({ type: 'show-cards', cards: panel.cards })}>
      Show cards
    </button>
  );
}

/** Rabbit hunting: the cards that would have come, for the whole table (stage D5). */
function RabbitButton({ send }: { send: Send }) {
  return (
    <button className="act act-quiet act-rabbit" type="button" onClick={() => send({ type: 'rabbit' })}>
      Rabbit
    </button>
  );
}

function ResultBox({ view, sinceEnd, sinceRabbit, step, send }: { view: TableView; sinceEnd: number; sinceRabbit: number | null; step: number | null; send: Send }) {
  const rows = resultRows(view, step);
  const sum = useSum(view);
  const line = nextLine(view, sinceEnd, sinceRabbit, step);
  return (
    <>
      <div className={`result-line ${canRabbit(view) ? 'result-rabbit' : ''}`}>
      <div className={`results ${rows.length > 2 ? 'results-many' : ''}`}>
        {rows.map((row, k) => (
          <div className="result" key={k}>
            {row.board !== null && <span className={`ix ix-${row.board}`}>{row.board}</span>}
            <span className="result-who">
              {row.nick}
              {row.words !== '' && ` · ${row.words}`}
            </span>
            <span className="result-sum" title={sum.title(row.amount)}>+{sum.text(row.amount)}</span>
          </div>
        ))}
      </div>
      {canRabbit(view) && <RabbitButton send={send} />}
      </div>
      <div className="next-line">
        {line.text}
        {line.seconds !== null && ` через ${line.seconds} с`}
        {line.game !== null && ` · ${line.game}`}
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sheets over the table
// ---------------------------------------------------------------------------

function SheetBox({
  title,
  note,
  kind,
  className = '',
  onClose,
  children,
}: {
  title: string;
  note?: string;
  kind: 'chat' | 'full';
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section className={`sheet sheet-${kind} ${className}`} aria-label={title}>
      <div className="sheet-head">
        <div>
          <div className="sheet-title">{title}</div>
          {note !== undefined && <div className="sheet-note">{note}</div>}
        </div>
        <button className="rb rb-icon" type="button" aria-label="Закрыть" onClick={onClose}>
          <Icon d="M6 6l12 12M18 6L6 18" />
        </button>
      </div>
      <div className="sheet-body">{children}</div>
    </section>
  );
}

function KeyInfo({ view, mark, wrong }: { view: TableView; mark: string | null; wrong: string | null }) {
  const hand = view.hand;
  return (
    <div className="key-info">
      <p className={`key-line shield-${mark ?? 'none'}`}>{keyNotice(mark as never) ?? 'В этой раздаче вашего ключа нет: вы не сидите за столом или раздача ещё не сдана.'}</p>
      {wrong !== null && <p className="check-bad">{wrong}</p>}
      <p className="menu-note">
        Колода каждой раздачи считается из секрета сервера и ключей игроков. Сервер объявил обязательство на свой секрет до того, как пришёл хоть один ключ, а после закрытия стола все секреты
        раскрываются для проверки.
      </p>
      {hand !== null && (
        <p className="hash">
          Обязательство сервера, раздача {hand.handNo}: <code>{hand.serverCommitment}</code>
        </p>
      )}
    </div>
  );
}

function SeatRequest({ view, seat, onCancel, onSend }: { view: TableView; seat: number; onCancel: () => void; onSend: Send }) {
  const [buyIn, setBuyIn] = useState(String(view.config.buyIn));
  if (view.you?.left === true) {
    return (
      <div className="form-block">
        <p>
          {view.you.benched === true
            ? `Хост убрал вас с места. Вы вернётесь со стеком ${chips(view.you.stack)}, когда хост подтвердит.`
            : `Вы вернётесь со стеком ${chips(view.you.stack)}, хост для этого не нужен.`}
        </p>
        <div className="row-2">
          <button className="act act-quiet" type="button" onClick={onCancel}>
            Отмена
          </button>
          <button className="act act-main" type="button" onClick={() => onSend({ type: 'request-seat', seat, buyIn: 1 })}>
            Вернуться за стол
          </button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="form-block"
      onSubmit={(event) => {
        event.preventDefault();
        onSend({ type: 'request-seat', seat, buyIn: Number(buyIn) });
      }}
    >
      <p>Хост подтвердит место и закуп.</p>
      <label className="field">
        Закуп
        <input inputMode="numeric" value={buyIn} onChange={(event) => setBuyIn(event.target.value)} />
      </label>
      <div className="row-2">
        <button className="act act-quiet" type="button" onClick={onCancel}>
          Отмена
        </button>
        <button className="act act-main" type="submit">
          Попросить место
        </button>
      </div>
    </form>
  );
}


type MenuPart = null | 'rebuy' | 'options' | 'settings' | 'players' | 'close';

function TableMenu({
  view,
  send,
  prefs,
  onPrefs,
  queued,
  onQueue,
  onLog,
  onReplay,
  leaving,
  onLeave,
}: {
  view: TableView;
  send: Send;
  prefs: Prefs;
  onPrefs: (prefs: Prefs) => void;
  queued: number | null;
  onQueue: (amount: number | null) => void;
  onLog: () => void;
  onReplay: () => void;
  leaving: boolean;
  onLeave: () => void;
}) {
  const [open, setOpen] = useState<MenuPart>(null);
  const you = view.you;
  const rows = [...tableChart(view)].sort((a, b) => b.result - a.result);
  const rebuy = rebuyPanel(view, 0);
  const [more, setMore] = useState('');
  const others = view.players.filter((player) => player.playerId !== you?.playerId);
  const votes = voteOptions(view);
  const flip = (part: MenuPart) => setOpen(open === part ? null : part);
  const seated = you !== null && you.seat !== null && view.closed === null;
  return (
    <div className="menu">
      <p className="hands-done">{handsLine(view)}</p>
      {rows.length === 0 ? <p className="menu-note">Пока никто не сел.</p> : <Chart rows={rows} />}

      {seated && (
        <>
          <div className="sec">МОИ ДЕЙСТВИЯ</div>
          <div className="mb-grid">
            <button className={`mb ${open === 'rebuy' ? 'mb-on' : ''}`} type="button" onClick={() => flip('rebuy')}>
              Докуп
            </button>
            <button className={`mb ${leaving ? 'mb-on' : ''}`} type="button" aria-pressed={leaving} onClick={onLeave}>
              {leaving ? 'Leave seat после раздачи · отменить' : 'Leave seat'}
            </button>
            <button className={`mb ${open === 'options' ? 'mb-on' : ''}`} type="button" onClick={() => flip('options')}>
              Сукно, колода, звук
            </button>
            <button
              className="mb"
              type="button"
              onClick={() => onPrefs({ ...prefs, rit: prefs.rit === 'ask' ? 'always' : prefs.rit === 'always' ? 'never' : 'ask' })}
            >
              Run it twice: {RIT_WORDS[prefs.rit]}
            </button>
            <button className="mb" type="button" onClick={onLog}>
              Лог раздач
            </button>
            <button className="mb" type="button" onClick={onReplay}>
              Реплеер
            </button>
            {straddleSwitch(view) !== null && (
              <button
                className={`mb ${straddleSwitch(view)?.on ? 'mb-on' : ''}`}
                type="button"
                aria-pressed={straddleSwitch(view)?.on}
                onClick={() => send({ type: 'set-straddle', on: !(straddleSwitch(view)?.on ?? false) })}
              >
                Straddle, когда я UTG: {straddleSwitch(view)?.on ? 'да' : 'нет'}
              </button>
            )}
          </div>
          {open === 'rebuy' && (
            <div className="menu-open">
              {you?.rebuyRequest != null ? (
                <p className="menu-note">Хост подтвердит докуп {chips(you?.rebuyRequest ?? 0)}.</p>
              ) : queued !== null ? (
                <>
                  <p className="menu-note">Докуп {chips(queued)} уйдёт хосту, когда раздача кончится или после Fold.</p>
                  <button className="mb" type="button" onClick={() => onQueue(null)}>
                    Отменить
                  </button>
                </>
              ) : (
                <form
                  className="inline-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const amount = Number(more.replace(/\s/g, ''));
                    if (Number.isSafeInteger(amount) && amount > 0) {
                      if (rebuy !== null) send({ type: 'rebuy', amount });
                      else onQueue(amount);
                    }
                    setMore('');
                  }}
                >
                  <input inputMode="numeric" placeholder="Сколько фишек" aria-label="Докуп, фишек" value={more} onChange={(event) => setMore(event.target.value)} />
                  <button className="mb mb-main" type="submit">
                    Попросить докуп
                  </button>
                </form>
              )}
              {rebuy?.limit != null && <p className="menu-note">До {chips(rebuy.limit)} — сразу, больше — через хоста.</p>}
              {rebuy === null && you?.rebuyRequest == null && queued === null && (
                <p className="menu-note">Вы в раздаче: просьба уйдёт хосту, когда раздача кончится или после Fold.</p>
              )}
            </div>
          )}
        </>
      )}
      {(!seated || open === 'options') && (
        <>
          {!seated && <div className="sec">ВИД СТОЛА</div>}
          <Options prefs={prefs} onPrefs={onPrefs} />
        </>
      )}

      {you !== null && view.closed === null && (you.host || you.owner || (you.seat !== null && votes.length > 0)) && (
        <>
          <div className="sec">ХОСТ</div>
          <div className="mb-grid">
            {you.host && (
              <button className={`mb ${open === 'settings' ? 'mb-on' : ''}`} type="button" onClick={() => flip('settings')}>
                Настройки стола
              </button>
            )}
            <button className={`mb ${open === 'players' ? 'mb-on' : ''}`} type="button" onClick={() => flip('players')}>
              Игроки и права
            </button>
            {/* The creator of the table alone closes it, whoever has the host's right now. */}
            {you.owner && (
              <button className="mb mb-danger mb-wide" type="button" disabled={view.closing} onClick={() => flip('close')}>
                {view.closing ? 'Стол закроется после этой раздачи' : 'Закрыть стол и раскрыть секреты'}
              </button>
            )}
          </div>
          {open === 'settings' && you.host && <HostSettings view={view} send={send} />}
          {open === 'close' && you.owner && !view.closing && (
            <div className="menu-open">
              <p className="menu-note">После закрытия раздач больше не будет, а все секреты раздач откроются для проверки.</p>
              <div className="row-2">
                <button className="mb" type="button" onClick={() => setOpen(null)}>
                  Не закрывать
                </button>
                <button className="mb mb-main" type="button" onClick={() => send({ type: 'close-table' })}>
                  Да, закрыть стол
                </button>
              </div>
            </div>
          )}
          {open === 'players' && (
            <div className="menu-open">
              {you.owner && !you.host && (
                <button className="mb mb-main" type="button" onClick={() => send({ type: 'take-host' })}>
                  Забрать право хоста
                </button>
              )}
              {(you.host || you.owner) &&
                others.map((player) => (
                  <div className="menu-player" key={player.playerId}>
                    <span>{player.nick}</span>
                    <div className="menu-player-acts">
                      {/* The creator of the table alone resets a pin: a reset pin opens the seat to whoever signs in first. */}
                      {you.owner && (
                        <button className="mb" type="button" onClick={() => send({ type: 'reset-pin', playerId: player.playerId })}>
                          Сбросить пин-код
                        </button>
                      )}
                      {you.host && player.seat !== null && (
                        <button className="mb" type="button" onClick={() => send({ type: 'transfer-host', playerId: player.playerId })}>
                          Передать право
                        </button>
                      )}
                      {/* A player who keeps holding his key back: off his seat, back only when the host seats him. */}
                      {you.host && player.seat !== null && (
                        <button className="mb" type="button" onClick={() => send({ type: 'unseat', playerId: player.playerId })}>
                          Убрать с места
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              {you.owner && others.length > 0 && <p className="menu-note">После сброса игрок входит со своим ником и задаёт новый пин-код.</p>}
              {!you.host && you.seat !== null && votes.length > 0 && (
                <>
                  <p className="menu-note">Временный хост: решает большинство игроков за столом на связи.</p>
                  {votes.map((option) => (
                    <div className="menu-player" key={option.playerId}>
                      <span>
                        {option.nick}
                        {option.votes > 0 && <span className="chart-note"> {option.votes} гол.</span>}
                      </span>
                      <button className={`mb ${option.mine ? 'mb-main' : ''}`} type="button" disabled={option.mine} onClick={() => send({ type: 'vote-host', playerId: option.playerId })}>
                        {option.mine ? 'Ваш голос' : 'Голосовать'}
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const FELTS: Array<{ key: Prefs['felt']; name: string }> = [
  { key: 'emerald', name: 'Изумруд' },
  { key: 'emerald-gold', name: 'Изумруд, золото' },
  { key: 'midnight', name: 'Полночь' },
  { key: 'graphite', name: 'Графит, золото' },
  { key: 'roulette', name: 'Рулетка' },
  { key: 'roulette-wheel', name: 'Колесо рулетки' },
];

function Options({ prefs, onPrefs }: { prefs: Prefs; onPrefs: (prefs: Prefs) => void }) {
  return (
    <div className="options">
      <div className="opt-title">Сукно</div>
      <div className="opt-row opt-4 opt-felts">
        {FELTS.map((felt) => (
          <button key={felt.key} type="button" className={`swatch swatch-${felt.key} ${prefs.felt === felt.key ? 'opt-on' : ''}`} aria-pressed={prefs.felt === felt.key} onClick={() => onPrefs({ ...prefs, felt: felt.key })}>
            {felt.name}
          </button>
        ))}
      </div>
      <div className="opt-title">Колода</div>
      <div className="opt-row opt-2">
        <button type="button" className={`seg ${prefs.deck === 'two' ? 'opt-on' : ''}`} aria-pressed={prefs.deck === 'two'} onClick={() => onPrefs({ ...prefs, deck: 'two' })}>
          Два цвета
        </button>
        <button type="button" className={`seg ${prefs.deck === 'four' ? 'opt-on' : ''}`} aria-pressed={prefs.deck === 'four'} onClick={() => onPrefs({ ...prefs, deck: 'four' })}>
          Четыре цвета
        </button>
      </div>
      <div className="opt-title">Звук</div>
      <div className="opt-row opt-4">
        {(['all', 'quiet', 'important', 'off'] as SoundMode[]).map((mode) => (
          <button key={mode} type="button" className={`seg ${prefs.sound === mode ? 'opt-on' : ''}`} aria-pressed={prefs.sound === mode} onClick={() => onPrefs({ ...prefs, sound: mode })}>
            {SOUND_WORDS[mode]}
          </button>
        ))}
      </div>
      <div className="opt-title">Суммы на столе</div>
      <div className="opt-row opt-2">
        <button type="button" className={`seg ${prefs.units === 'chips' ? 'opt-on' : ''}`} aria-pressed={prefs.units === 'chips'} onClick={() => onPrefs({ ...prefs, units: 'chips' })}>
          В фишках
        </button>
        <button type="button" className={`seg ${prefs.units === 'bb' ? 'opt-on' : ''}`} aria-pressed={prefs.units === 'bb'} onClick={() => onPrefs({ ...prefs, units: 'bb' })}>
          В BB
        </button>
      </div>
      <div className="opt-title">Карты</div>
      <div className="opt-row opt-2">
        <button type="button" className={`seg ${prefs.face === 'classic' ? 'opt-on' : ''}`} aria-pressed={prefs.face === 'classic'} onClick={() => onPrefs({ ...prefs, face: 'classic' })}>
          Классика
        </button>
        <button type="button" className={`seg ${prefs.face === 'jumbo' ? 'opt-on' : ''}`} aria-pressed={prefs.face === 'jumbo'} onClick={() => onPrefs({ ...prefs, face: 'jumbo' })}>
          Jumbo
        </button>
      </div>
      <div className="opt-sample">
        {['As', 'Kh', 'Qd', 'Jc'].map((card) => (
          <Card key={card} card={card} size="sample" />
        ))}
      </div>
    </div>
  );
}

function Chart({ rows }: { rows: ReturnType<typeof tableChart> }) {
  const sign = (value: number): string => (value > 0 ? `+${chips(value)}` : chips(value));
  const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return (
    <table className="chart">
      <thead>
        <tr>
          <th scope="col">ИГРОК</th>
          <th scope="col">ЗАКУП</th>
          <th scope="col">СТЕК</th>
          <th scope="col">ИТОГ</th>
          <th scope="col" title="Раздач, в которых игрок получил фишки из банка">ВЫИГРАЛ</th>
          <th scope="col">ДОКУПЫ</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.playerId} className={row.me ? 'chart-me' : undefined}>
            <th scope="row">
              {row.nick}
              {row.note !== null && <span className="chart-note">{row.note}</span>}
            </th>
            <td>{chips(row.buyIns)}</td>
            <td>{chips(row.stack)}</td>
            <td className={row.result > 0 ? 'up' : row.result < 0 ? 'down' : undefined}>{sign(row.result)}</td>
            <td>{row.wins}</td>
            <td>{row.rebuys}</td>
          </tr>
        ))}
        <tr className="chart-sum">
          <th scope="row">Сумма итогов</th>
          <td>{chips(sum((row) => row.buyIns))}</td>
          <td>{chips(sum((row) => row.stack))}</td>
          <td>{chips(sum((row) => row.result))}</td>
          <td />
          <td>{sum((row) => row.rebuys)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function ChatPanel({ view, send, draft, onDraft }: { view: TableView; send: Send; draft: string; onDraft: (text: string) => void }) {
  const list = useRef<HTMLOListElement | null>(null);
  const lines = chatLines(view, clock);
  const last = lines.at(-1)?.key ?? 0;
  useEffect(() => {
    if (list.current !== null) list.current.scrollTop = list.current.scrollHeight;
  }, [last]);
  return (
    <div className="chat">
      <ol className="chat-lines" ref={list}>
        {lines.length === 0 && <li className="menu-note">Сообщений пока нет.</li>}
        {lines.map((line) => (
          <li key={line.key} className={`msg ${line.mine ? 'msg-mine' : ''}`}>
            <b>
              {line.mine ? 'Вы' : line.nick}
              <span>{line.time}</span>
            </b>
            {line.text}
          </li>
        ))}
      </ol>
      {canReact(view) && (
        <div className="chat-reacts">
          <Reactions send={send} />
        </div>
      )}
      {canChat(view) ? (
        <form
          className="chat-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim().length === 0) return;
            send({ type: 'chat', text: draft });
            onDraft('');
          }}
        >
          <input value={draft} maxLength={300} placeholder="Сообщение" aria-label="Сообщение" onChange={(event) => onDraft(event.target.value)} />
          <button className="send" type="submit" aria-label="Отправить" disabled={draft.trim().length === 0}>
            <Icon d="M5 12h14M13 6l6 6-6 6" />
          </button>
        </form>
      ) : (
        <p className="menu-note">Писать в чат могут те, кого хост посадил за стол.</p>
      )}
    </div>
  );
}

/** Where the random bomb pot plays: every game, Omaha (4, 5, 4-2, 5-2), the two-board games alone. */
const BOMB_CHANCE_CHOICES: Array<[BombChanceGames, string]> = [
  ['all', 'Все игры'],
  ['omaha', 'Омаха'],
  ['two-boards', '2 борда'],
];

function HostSettings({ view, send }: { view: TableView; send: (message: ClientMessage) => void }) {
  // What is set now, with what waits for the next hand.
  const base = { ...view.config, ...view.configNext };
  const [form, setForm] = useState<SettingsForm>(() => settingsForm(base));
  const [texts, setTexts] = useState<SettingsTexts>({});
  const changes = settingsChanges(form, base);
  const changed = Object.keys(changes).length > 0;
  const parts = settingsParts(form);
  const field = (key: SettingsNumber) => ({
    inputMode: 'numeric' as const,
    value: texts[key] ?? String(form[key]),
    onChange: (event: { target: { value: string } }) => {
      const typed = typeSetting(form, texts, key, event.target.value);
      setForm(typed.form);
      setTexts(typed.texts);
    },
  });
  const flag = (key: 'runItTwice' | 'rabbit' | 'straddle' | 'bombPot') => ({
    type: 'checkbox' as const,
    role: 'switch',
    checked: form[key],
    onChange: (event: { target: { checked: boolean } }) => setForm({ ...form, [key]: event.target.checked }),
  });
  const buyInBlinds = form.bigBlind > 0 ? inBigBlinds(form.buyIn, form.bigBlind) : '';
  return (
    <form
      className="menu-block settings sheet-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && settingsSaveable(form, texts)) send({ type: 'set-config', changes });
      }}
    >
      <h3>Настройки стола</h3>

      <fieldset className="door-group">
        <legend>Ставки</legend>
        <div className="door-stakes">
          <div className="door-field">
            <span id="set-blinds">Блайнды</span>
            <div className="door-blinds" role="group" aria-labelledby="set-blinds">
              <input aria-label="Малый блайнд" {...field('smallBlind')} />
              <span aria-hidden="true">/</span>
              <input aria-label="Большой блайнд" {...field('bigBlind')} />
            </div>
          </div>
          <label className="door-field">
            <span>Закуп</span>
            <div className="door-unit">
              <input {...field('buyIn')} />
              {buyInBlinds !== '' && <small>{buyInBlinds}</small>}
            </div>
          </label>
        </div>
      </fieldset>

      <GamesField id="set" value={form} onChange={({ games, mode }) => setForm({ ...form, games, mode })} note={settingsGameNote(form.games, nextHandPlayers(view))} />

      <fieldset className="door-group">
        <legend>Правила</legend>
        <label className="door-switch">
          <span>
            <b>Run it twice</b>
            <small>При олл-ине борд можно раздать дважды</small>
          </span>
          <input {...flag('runItTwice')} />
        </label>
        <label className="door-switch">
          <span>
            <b>Rabbit hunting</b>
            <small>После раздачи можно открыть карты, которые не вышли</small>
          </span>
          <input {...flag('rabbit')} />
        </label>
        <label className="door-switch">
          <span>
            <b>Straddle</b>
            <small>UTG ставит 2 BB вслепую. Каждый игрок включает его себе в меню: Мои действия</small>
          </span>
          <input {...flag('straddle')} />
        </label>
      </fieldset>

      <fieldset className="door-group">
        <legend>Бомб-пот</legend>
        <label className="door-switch">
          <span>
            <b>4-2 и 5-2 всегда бомб-пот</b>
            <small>Все вносят взнос, торги начинаются с флопа</small>
          </span>
          <input {...flag('bombPot')} />
        </label>
        <div className="door-stakes">
          <label className="door-field">
            <span>Случайный бомб-пот</span>
            <div className="door-unit">
              <input {...field('bombChance')} />
              <small>% раздач</small>
            </div>
          </label>
          {parts.fee && (
            <label className="door-field">
              <span>Взнос</span>
              <div className="door-unit">
                <input {...field('bombBigBlinds')} />
                <small>BB</small>
              </div>
            </label>
          )}
        </div>
        {parts.chanceIn && (
          <div className="door-field">
            <span id="set-chance">Случайный — в каких играх</span>
            <div className="door-seg door-seg-3" role="group" aria-labelledby="set-chance">
              {BOMB_CHANCE_CHOICES.map(([scope, words]) => (
                <button key={scope} type="button" aria-pressed={form.bombChanceIn === scope} onClick={() => setForm({ ...form, bombChanceIn: scope })}>
                  {words}
                </button>
              ))}
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="door-group">
        <legend>Время</legend>
        <div className="door-field">
          <span id="set-show">Показ вскрытия</span>
          <div className="door-seg door-seg-4" role="group" aria-labelledby="set-show">
            {SHOWDOWN_SECONDS.map((seconds) => (
              <button key={seconds} type="button" aria-pressed={shownShowdown(form) === seconds} onClick={() => setForm(pickShowdown(form, base, seconds))}>
                {seconds} с
              </button>
            ))}
          </div>
        </div>
        <p className="door-note-line">
          Сколько стол показывает итог вскрытия до следующей раздачи.{base.foldPauseMs != null && ' Без вскрытия — 3 с'}
        </p>
        <div className="door-stakes">
          <label className="door-field">
            <span>На ход</span>
            <div className="door-unit">
              <input {...field('turnSeconds')} />
              <small>с</small>
            </div>
          </label>
          <label className="door-field">
            <span>Доп. время</span>
            <div className="door-unit">
              <input {...field('timeSeconds')} />
              <small>с</small>
            </div>
          </label>
          <label className="door-field">
            <span>Цена доп. времени</span>
            <div className="door-unit">
              <input {...field('timePrice')} />
              <small>фишек</small>
            </div>
          </label>
        </div>
        <p className="door-note-line">
          Во время хода у игрока кнопка <b>{parts.timeButton}</b>
        </p>
      </fieldset>

      {view.configNext !== null && <p className="menu-note">Изменения вступят в силу со следующей раздачи.</p>}
      <div className="settings-go">
        <button
          className="btn btn-quiet"
          type="button"
          disabled={!changed && Object.keys(texts).length === 0}
          onClick={() => {
            setForm(settingsForm(base));
            setTexts({});
          }}
        >
          Как было
        </button>
        <button className="btn btn-main" type="submit" disabled={!changed || !settingsSaveable(form, texts)}>
          Сохранить
        </button>
      </div>
    </form>
  );
}


const REPLAY_ICONS = {
  prevHand: 'M6 5v14M19 6l-9 6 9 6z',
  back: 'M15 6l-6 6 6 6',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  forward: 'M9 6l6 6-6 6',
  nextHand: 'M18 5v14M5 6l9 6-9 6z',
};

/** Stage D4: a played hand step by step on a table of its own, made only of the log (replaySteps). */
function Replayer({ view, send, log, start }: { view: TableView; send: Send; log: ClientState['log']; start: number | null }) {
  useEffect(() => {
    send({ type: 'get-log' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hands = useMemo(() => replayHands(log ?? []), [log]);
  const [handNo, setHandNo] = useState(start);
  const [speed, setSpeed] = useState<1 | 2>(1);
  // The table as it was when the replayer opened: the views that keep coming do not restart the hand.
  const [base] = useState(view);
  if (log === null) return <p className="menu-note">Загружаем лог…</p>;
  if (hands.length === 0) return <p className="menu-note">Сыгранных раздач ещё нет.</p>;
  const found = hands.findIndex((entry) => entry.handNo === handNo);
  const index = found < 0 ? hands.length - 1 : found;
  const entry = hands[index] as LogHandView;
  const go = (k: number) => setHandNo((hands[k] as LogHandView).handNo);
  return (
    <ReplayHand
      key={entry.handNo}
      entry={entry}
      base={base}
      speed={speed}
      onSpeed={setSpeed}
      onPrev={index > 0 ? () => go(index - 1) : null}
      onNext={index < hands.length - 1 ? () => go(index + 1) : null}
    />
  );
}

function ReplayHand({
  entry,
  base,
  speed,
  onSpeed,
  onPrev,
  onNext,
}: {
  entry: LogHandView;
  base: TableView;
  speed: 1 | 2;
  onSpeed: (speed: 1 | 2) => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const steps = useMemo(() => replaySteps(entry, base).map((step) => ({ ...step, view: compactSeats(step.view) })), [entry, base]);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(true);
  // Back a step: shown at once; forward: through the queue of the game.
  const [jump, setJump] = useState(true);
  const last = steps.length - 1;
  const step = steps[Math.min(at, last)] as (typeof steps)[number];
  const paced = usePaced(step.view, speed, jump);
  useEffect(() => {
    if (!playing) return;
    if (at >= last) {
      setPlaying(false);
      return;
    }
    const before = at > 0 ? (steps[at - 1]?.view ?? null) : null;
    const timer = window.setTimeout(() => {
      setJump(false);
      setAt(at + 1);
    }, replayHoldMs(before, step.view) / speed);
    return () => window.clearTimeout(timer);
  }, [playing, at, speed, last, steps, step]);
  const move = (k: number) => {
    setJump(k < at);
    setAt(Math.max(0, Math.min(last, k)));
  };
  const toggle = () => {
    if (playing) setPlaying(false);
    else {
      if (at >= last) move(0);
      setPlaying(true);
    }
  };
  const time = new Date(entry.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return (
    <div className="replay" data-hand={entry.handNo}>
      <p className="replay-hand">
        Раздача {entry.handNo} · {gameTitle(entry.variant)} · {time}
      </p>
      <div className="replay-felt">
        <Felt
          replay
          view={paced.view ?? step.view}
          pace={paced.kind}
          elapsed={0}
          reactions={[]}
          canSit={false}
          onSit={() => undefined}
          picking={false}
          picked={null}
          onPick={() => undefined}
          runout={null}
        />
      </div>
      <p className="replay-step" aria-live="polite">
        <b>{step.label}</b>
        <span>
          {Math.min(at, last) + 1} / {steps.length}
        </span>
      </p>
      <div className="replay-controls">
        <button className="rb rb-icon" type="button" aria-label="Предыдущая раздача" disabled={onPrev === null} onClick={() => onPrev?.()}>
          <Icon d={REPLAY_ICONS.prevHand} />
        </button>
        <button
          className="rb rb-icon"
          type="button"
          aria-label="Шаг назад"
          disabled={at === 0}
          onClick={() => {
            setPlaying(false);
            move(at - 1);
          }}
        >
          <Icon d={REPLAY_ICONS.back} />
        </button>
        <button className="rb rb-icon replay-play" type="button" aria-label={playing ? 'Пауза' : 'Воспроизвести'} onClick={toggle}>
          <Icon d={playing ? REPLAY_ICONS.pause : REPLAY_ICONS.play} />
        </button>
        <button
          className="rb rb-icon"
          type="button"
          aria-label="Шаг вперёд"
          disabled={at >= last}
          onClick={() => {
            setPlaying(false);
            move(at + 1);
          }}
        >
          <Icon d={REPLAY_ICONS.forward} />
        </button>
        <button className="rb rb-icon" type="button" aria-label="Следующая раздача" disabled={onNext === null} onClick={() => onNext?.()}>
          <Icon d={REPLAY_ICONS.nextHand} />
        </button>
        <button className="rb replay-speed" type="button" aria-label="Скорость" onClick={() => onSpeed(speed === 1 ? 2 : 1)}>
          ×{speed}
        </button>
      </div>
    </div>
  );
}

/** A small card of the log: the rank and the suit in one line, in the colours of the player's deck. */
function Mini({ card, dim = false, fresh = false }: { card: string; dim?: boolean; fresh?: boolean }) {
  const face = cardFace(card);
  return (
    <span className={`mini suit-${face.suitName} ${dim ? 'mini-dim' : ''} ${fresh ? 'mini-fresh' : ''}`} role="img" aria-label={face.label}>
      {face.rank}
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#suit-${face.suitName}`} />
      </svg>
    </span>
  );
}

/** The mark of a line of the log: letters for the blinds, a drawing for the rest; its colour says what kind of thing happened. */
const FEED_MARKS: Record<FeedIcon, { tone: string; text?: string; d?: string }> = {
  sb: { tone: 'blind', text: 'SB' },
  bb: { tone: 'blind', text: 'BB' },
  st: { tone: 'blind', text: 'ST' },
  ante: { tone: 'gold', text: 'A' },
  fold: { tone: 'red', d: 'M6 6l12 12M18 6L6 18' },
  check: { tone: 'grey', d: 'M5 12.5l4.5 4.5L19 7.5' },
  call: { tone: 'blue', d: 'M5 12h13M13 7l5 5-5 5' },
  bet: { tone: 'green', d: 'M12 19V6M7 11l5-5 5 5' },
  raise: { tone: 'green', d: 'M7 12l5-5 5 5M7 18l5-5 5 5' },
  eye: { tone: 'gold', d: 'M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z' },
  back: { tone: 'grey', d: 'M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-1' },
  rit: { tone: 'blue', d: 'M4 8h13l-3-3M20 16H7l3 3' },
  rabbit: { tone: 'grey', d: 'M8 11V5a2 2 0 014 0v6M12 11V6a2 2 0 014 0v6a6 6 0 01-12 0' },
  time: { tone: 'grey', d: 'M12 7v5l3 2M12 3.5a8.5 8.5 0 100 17 8.5 8.5 0 000-17z' },
  discard: { tone: 'grey', d: 'M7 4h10v16H7zM10 12h4' },
  cards: { tone: 'gold', d: 'M5 5h9v14H5zM14 8l5 1.5-3 10-2-.6' },
  stacks: { tone: 'grey', d: 'M5 7h14M5 12h14M5 17h14' },
  deck: { tone: 'grey', d: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z' },
  chips: { tone: 'green', d: 'M12 4.5a7.5 7.5 0 100 15 7.5 7.5 0 000-15zM12 9v6M9 12h6' },
  seat: { tone: 'grey', d: 'M7 4v9h10V4M5 20v-7h14v7' },
  away: { tone: 'grey', d: 'M9 6v12M15 6v12' },
  gear: { tone: 'grey', d: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3' },
  host: { tone: 'gold', d: 'M12 4l2.4 5 5.6.7-4.1 3.8 1 5.5-4.9-2.7L7.1 19l1-5.5L4 9.7 9.6 9z' },
  warn: { tone: 'red', d: 'M12 4l9 16H3zM12 10v5M12 17.5v.5' },
  lock: { tone: 'grey', d: 'M7 11V8a5 5 0 0110 0v3M5 11h14v9H5z' },
  game: { tone: 'blue', d: 'M5 5h9v14H5zM14 8l5 1.5-3 10-2-.6' },
  note: { tone: 'grey', d: 'M5 12h.01M12 12h.01M19 12h.01' },
};

function FeedMark({ icon }: { icon: FeedIcon }) {
  const mark = FEED_MARKS[icon];
  return (
    <span className={`feed-mark feed-${mark.tone}`} aria-hidden="true">
      {mark.text ?? (
        <svg viewBox="0 0 24 24">
          <path d={mark.d} />
        </svg>
      )}
    </span>
  );
}

const feedParts = (parts: Part[]) =>
  parts.map((part, k) => (typeof part === 'string' ? part : 'b' in part ? <b key={k}>{part.b}</b> : <span key={k} className="feed-tag">{part.tag}</span>));

/** One row of the feed. */
function FeedLine({ row, onReplay }: { row: FeedRow; onReplay: (handNo: number) => void }) {
  // The commitment of the deck is long: its ends are shown, the whole of it comes by a tap.
  const [whole, setWhole] = useState(false);
  if (row.kind === 'start') {
    return (
      <div className="feed-start" id={`feed-start-${row.handNo}`}>
        <time>{clock(row.at)}</time>
        <b>РАЗДАЧА {row.handNo}</b>
        <span className="feed-game">
          {row.game}
          {row.bomb && <span className="feed-tag feed-tag-gold">Bomb Pot</span>}
          {row.double && <span className="feed-tag">2 борда</span>}
        </span>
        <button className="feed-replay" type="button" onClick={() => onReplay(row.handNo)}>
          Реплей
        </button>
      </div>
    );
  }
  if (row.kind === 'end') {
    return (
      <div className="feed-end" id={`feed-hand-${row.handNo}`}>
        КОНЕЦ РАЗДАЧИ {row.handNo}
        {row.took !== '' && ` · ${row.took}`}
      </div>
    );
  }
  if (row.kind === 'street') {
    return (
      <div className="feed-street" aria-label={feedText(row)}>
        <time>{clock(row.at)}</time>
        <b>{row.label}</b>
        <div className="feed-boards">
          {row.rows.map((board, k) => (
            <div className="feed-board" key={k}>
              {board.label !== null && <span className={`ix ix-${board.label}`}>{board.label}</span>}
              {board.cards.map((card, n) => (
                <Mini key={card} card={card} fresh={n >= board.cards.length - board.fresh} />
              ))}
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (row.kind === 'result') {
    return (
      <div className="feed-result" aria-label={feedText(row)}>
        <div className="feed-result-title">{row.title}</div>
        {row.wins.map((win, k) => (
          <div className="feed-win" key={k}>
            <div className="feed-win-who">
              <span>
                <b>{win.nick}</b> забрал
                {win.label !== null && <span className={`feed-tag feed-tag-b${win.board ?? 0}`}>{win.label}</span>}
              </span>
              <small>{win.fold ? 'остальные Fold' : (win.words ?? '')}</small>
              {win.five.length > 0 && (
                <div className="feed-cards">
                  {win.five.map((card) => (
                    <Mini key={card} card={card} />
                  ))}
                </div>
              )}
            </div>
            <div className="feed-win-sum">
              <b>{chips(win.amount)}</b>
              {win.parts.length > 1 && <small>{win.parts.map((part) => chips(part)).join(' + ')}</small>}
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={`feed-line ${row.grey === true ? 'feed-off' : ''}`}>
      <time>{clock(row.at)}</time>
      <FeedMark icon={row.icon} />
      <span className="feed-words">
        {row.full !== undefined ? (
          <button className="feed-deck" type="button" onClick={() => setWhole(!whole)}>
            {whole ? `Обязательство колоды ${row.full}` : feedParts(row.parts)}
          </button>
        ) : (
          feedParts(row.parts)
        )}
        {row.allIn === true && <span className="feed-tag feed-tag-red">ALL-IN</span>}
        {row.cards !== undefined && (
          <span className="feed-cards">
            {row.cards.map((one) => (
              <Mini key={one.card} card={one.card} dim={one.dim === true} />
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/** How many hands the feed draws at first, and how many more each time its end comes near: 300 hands are not drawn at once. */
const FEED_STEP = 12;

function LogBlock({
  view,
  send,
  log,
  onReplay,
}: {
  view: TableView;
  send: (message: ClientMessage) => void;
  log: ClientState['log'];
  onReplay: (handNo: number) => void;
}) {
  // The log comes on request: asked once when the panel opens.
  useEffect(() => {
    send({ type: 'get-log' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // One feed for all the hands, the newest at the top (stage D10, 5).
  const blocks = useMemo(() => logFeed(log ?? [], view.you?.nick ?? null).reverse(), [log, view.you?.nick]);
  const hands = useMemo(() => blocks.flatMap((block) => (block.handNo === null ? [] : [block.handNo])), [blocks]);
  const [drawn, setDrawn] = useState(FEED_STEP);
  const shown = useMemo(() => {
    // So many hands, with the notes between them.
    let left = drawn;
    const out: typeof blocks = [];
    for (const block of blocks) {
      if (block.handNo !== null && left === 0) break;
      out.push(block);
      if (block.handNo !== null) left -= 1;
    }
    return out;
  }, [blocks, drawn]);
  const box = useRef<HTMLDivElement | null>(null);
  // The hand at the top of the sheet: the arrows go from it.
  const [at, setAt] = useState<number | null>(null);
  const current = at ?? hands[0] ?? null;
  const onScroll = () => {
    const el = box.current;
    if (el === null) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 600 && drawn < hands.length) setDrawn((count) => count + FEED_STEP);
    const top = el.getBoundingClientRect().top;
    const first = [...el.querySelectorAll<HTMLElement>('[data-hand]')].find((one) => one.getBoundingClientRect().bottom > top + 8);
    setAt(first === undefined ? null : Number(first.dataset.hand));
  };
  // New lines come at the top: whoever has scrolled down to older hands stays where he reads.
  const height = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    if (el.scrollTop > 40 && height.current > 0) el.scrollTop += el.scrollHeight - height.current;
    height.current = el.scrollHeight;
  }, [blocks]);
  const [target, setTarget] = useState<number | null>(null);
  const go = (step: 1 | -1) => {
    const k = current === null ? -1 : hands.indexOf(current);
    const next = hands[k + step];
    if (next === undefined) return;
    // The hand may be further than the feed has drawn yet.
    setDrawn((count) => Math.max(count, hands.indexOf(next) + 2));
    setTarget(next);
  };
  useEffect(() => {
    if (target === null) return;
    const el = box.current?.querySelector<HTMLElement>(`[data-hand="${target}"]`);
    if (el != null && box.current !== null) box.current.scrollTop = el.offsetTop - box.current.offsetTop;
    setAt(target);
    setTarget(null);
  }, [target, shown]);
  // On a laptop the arrow keys do the same, unless a field has the keyboard.
  const keys = useRef(go);
  keys.current = go;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select')) return;
      if (event.key === 'ArrowLeft') keys.current(-1);
      if (event.key === 'ArrowRight') keys.current(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const download = () => {
    // In the old order and form, with the time at each line.
    const all = (log ?? []).map((entry) => logText(entry, clock));
    const body = all.map((entry) => [entry.title, ...entry.lines].filter((line) => line !== null).join('\n')).join('\n\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `bph-${view.tableId}-log.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const k = current === null ? -1 : hands.indexOf(current);
  const newer = k > 0 ? hands[k - 1] : undefined;
  const older = k >= 0 ? hands[k + 1] : undefined;
  return (
    <div className="menu-block log-block feed-block">
      <p className="hands-done">
        {handsLine(view)}
        <button className="feed-refresh" type="button" onClick={() => send({ type: 'get-log' })}>
          Обновить
        </button>
      </p>
      {log === null && <p className="menu-note">Загружаем лог…</p>}
      {log !== null && blocks.length === 0 && <p className="menu-note">Раздач ещё не было.</p>}
      <div className="feed" ref={box} onScroll={onScroll}>
        {shown.map((block, n) => (
          <div className={block.handNo === null ? 'feed-notes' : 'feed-hand'} key={block.handNo ?? `n${blocks.length - n}`} data-hand={block.handNo ?? undefined}>
            {[...block.rows].reverse().map((row, j) => (
              <FeedLine key={block.rows.length - j} row={row} onReplay={onReplay} />
            ))}
          </div>
        ))}
        {log !== null && blocks.length > 0 && (
          <p className="menu-note">До закрытия стола в логе ваши карты и те, что открыты на вскрытии или показаны кнопкой; после закрытия — все.</p>
        )}
      </div>
      {hands.length > 0 && (
        <div className="feed-foot">
          <button className="btn btn-quiet" type="button" disabled={newer === undefined} onClick={() => go(-1)}>
            ‹ {newer === undefined ? 'Новее нет' : `Раздача ${newer}`}
          </button>
          <button className="btn btn-quiet" type="button" disabled={older === undefined} onClick={() => go(1)}>
            {older === undefined ? 'Старше нет' : `Раздача ${older}`} ›
          </button>
          <button className="btn btn-quiet feed-save" type="button" onClick={download}>
            Скачать весь лог
          </button>
        </div>
      )}
    </div>
  );
}

type CheckResult =
  | { state: 'checking' }
  | { state: 'done'; ok: boolean; lines: CheckLine[] }
  | { state: 'failed'; text: string };

const CHECK_TONES: Record<CheckLine['tone'], string> = { ok: 'check-ok', bad: 'check-bad', note: 'menu-note' };

function ClosedPanel({ view, ownKeys, shownHands, onChecked }: { view: TableView; ownKeys: () => KeyRing; shownHands: () => ShownHands; onChecked: (found: SeenCheck) => void }) {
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
        // The file against itself is the verifier's; the file against what the server announced before the keys is ours.
        const file: unknown = JSON.parse(body);
        const keys = keysVerdict(ownKeysCheck(file, ownKeys()));
        // And the cards of the file against the cards this device was shown (stage D8).
        const found = seenCheck(file, ownKeys(), shownHands());
        if (!live) return;
        onChecked(found);
        setCheck(
          screen.kind === 'error'
            ? { state: 'failed', text: screen.title }
            : { state: 'done', ...checkOutcome(screen, keys, seenVerdict(found)) },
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
  // What the check found wrong goes over the table of the players: under it, on a phone, it is off the screen.
  const red = check.state === 'done' && !check.ok;
  const checked = (
    <div className="menu-block">
      <h3>Проверка раздач</h3>
      {check.state === 'checking' && <p className="menu-note">Проверяем раздачи…</p>}
      {check.state === 'failed' && <p className="check-bad">{check.text}</p>}
      {check.state === 'done' &&
        check.lines.map(({ text, tone }) => (
          <p className={CHECK_TONES[tone]} key={text}>
            {text}
          </p>
        ))}
      <div className="panel-row">
        <a className="btn btn-quiet" href={reveal} download>
          Скачать файл раскрытия
        </a>
        <a className="btn btn-quiet" href="/verify" target="_blank" rel="noreferrer">
          Проверить на странице проверки
        </a>
      </div>
    </div>
  );
  return (
    <section className="menu closed" aria-label="Итог игры">
      <h2>Итог игры</h2>
      {red && checked}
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
      {!red && checked}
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

