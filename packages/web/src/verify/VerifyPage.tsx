import { useEffect, useRef, useState, type DragEvent } from 'react';
import { EXAMPLE_NAME, EXAMPLE_TEXT } from './example';
import {
  checkText,
  type CardView,
  type CardsView,
  type HandDetails,
  type HandView,
  type Screen,
  type ValueRow,
} from './screen';

const VERIFIER_SOURCE = 'https://github.com/ma1-ma1/blind-poker-house/tree/main/packages/verifier';

type State =
  | { phase: 'idle' }
  | { phase: 'checking'; name: string }
  | { phase: 'done'; name: string; example: boolean; screen: Screen };

const UNREADABLE: Screen = {
  kind: 'error',
  title: 'Файл не прочитан',
  reasons: ['Браузер не смог прочитать файл. Выберите его ещё раз.'],
};

/**
 * The verification page. The chosen file is read and checked by this
 * browser only: nothing here sends it anywhere.
 */
export function VerifyPage() {
  const [state, setState] = useState<State>({ phase: 'idle' });
  const [dragging, setDragging] = useState(false);
  const latest = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLElement>(null);

  const verify = async (name: string, read: () => Promise<string>, example: boolean): Promise<void> => {
    const run = ++latest.current;
    setState({ phase: 'checking', name });
    let screen: Screen;
    try {
      screen = await checkText(await read());
    } catch {
      screen = UNREADABLE;
    }
    // A file chosen later wins over one still being checked.
    if (run === latest.current) setState({ phase: 'done', name, example, screen });
  };

  const verifyFile = (file: File | undefined): void => {
    if (file !== undefined) void verify(file.name, () => file.text(), false);
  };

  // A file dropped next to the drop zone must not make the browser leave the page.
  useEffect(() => {
    const keep = (event: globalThis.DragEvent): void => event.preventDefault();
    window.addEventListener('dragover', keep);
    window.addEventListener('drop', keep);
    return () => {
      window.removeEventListener('dragover', keep);
      window.removeEventListener('drop', keep);
    };
  }, []);

  // On a phone the result starts below the buttons, or the page is scrolled past it:
  // bring its top into view.
  useEffect(() => {
    const top = result.current?.getBoundingClientRect().top;
    if (state.phase === 'done' && top !== undefined && (top < 0 || top > window.innerHeight * 0.6)) {
      result.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [state]);

  const onDrag = (event: DragEvent<HTMLElement>, over: boolean): void => {
    event.preventDefault();
    setDragging(over);
  };

  return (
    <main className="verify">
      <header>
        <a className="brand" href="/">
          Blind Poker House
        </a>
        <h1>Проверка колод</h1>
        <p className="lead">
          Файл раскрытия стол публикует при закрытии: в нём секреты сервера, ключи игроков и все
          сданные карты. Страница пересчитывает колоду каждой раздачи и сверяет с ней каждую карту
          из файла.
        </p>
      </header>

      <section
        className={dragging ? 'drop drop-active' : 'drop'}
        onDragEnter={(event) => onDrag(event, true)}
        onDragOver={(event) => onDrag(event, true)}
        onDragLeave={(event) => onDrag(event, false)}
        onDrop={(event) => {
          onDrag(event, false);
          verifyFile(event.dataTransfer.files[0]);
        }}
      >
        <p className="drop-hint">Перетащите файл раскрытия сюда или выберите его</p>
        <div className="actions">
          <button type="button" className="primary" onClick={() => input.current?.click()}>
            Выбрать файл
          </button>
          <button
            type="button"
            onClick={() => void verify(EXAMPLE_NAME, async () => EXAMPLE_TEXT, true)}
          >
            Проверить пример
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            verifyFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
      </section>

      <p className="privacy">
        Файл не уходит на сервер: его читает и проверяет этот браузер. Код проверки открыт —{' '}
        <a href={VERIFIER_SOURCE} target="_blank" rel="noreferrer">
          packages/verifier
        </a>
        .
      </p>

      <section ref={result} className="result" aria-live="polite">
        {state.phase === 'checking' && <p className="checking">Проверяем {state.name}…</p>}
        {state.phase === 'done' && <Result name={state.name} example={state.example} screen={state.screen} />}
      </section>
    </main>
  );
}

function Result({ name, example, screen }: { name: string; example: boolean; screen: Screen }) {
  return (
    <>
      <p className="source">{example ? `Пример: ${name}` : `Файл: ${name}`}</p>
      {screen.kind === 'error' ? (
        <div className="summary summary-bad">
          <h2>
            <span className="mark" aria-hidden="true">✗</span>
            {screen.title}
          </h2>
          {screen.reasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      ) : (
        <>
          <div className={screen.ok ? 'summary summary-ok' : 'summary summary-bad'}>
            <h2>
              <span className="mark" aria-hidden="true">{screen.ok ? '✓' : '✗'}</span>
              {screen.headline}
            </h2>
            {screen.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
          <p className="tap-hint">Нажмите на раздачу, чтобы увидеть карты, хэши и ключи.</p>
          <ol className="hands">
            {screen.hands.map((hand, index) => (
              <Hand key={index} hand={hand} />
            ))}
          </ol>
        </>
      )}
    </>
  );
}

function Hand({ hand }: { hand: HandView }) {
  return (
    <li className={hand.ok ? 'hand hand-ok' : 'hand hand-bad'}>
      <details>
        <summary>
          <span className="hand-line">
            <span className="mark" aria-hidden="true">{hand.ok ? '✓' : '✗'}</span>
            <span className="hand-title">{hand.title}</span>
            <span className="hand-game">{hand.game}</span>
            <span className="hand-status">{hand.status}</span>
            {hand.voided !== null && <span className="badge">{hand.voided}</span>}
          </span>
          {/* A summary may hold only phrasing content, so the reasons are spans. */}
          {hand.reasons.length > 0 && (
            <span className="reasons">
              {hand.reasons.map((reason, index) => (
                <span className="reason" key={index}>
                  {reason}
                </span>
              ))}
            </span>
          )}
        </summary>
        {hand.details === null ? (
          <p className="muted details">В файле на месте этой раздачи не объект: показать нечего.</p>
        ) : (
          <Details details={hand.details} />
        )}
      </details>
    </li>
  );
}

function Details({ details }: { details: HandDetails }) {
  return (
    <div className="details">
      <ul className="facts">
        {details.facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>

      <h3>Карты игроков</h3>
      <div className="seats">
        {details.seats.map((seat) => (
          <div className="seat" key={seat.seat}>
            <div className="seat-head">
              <b>{seat.title}</b>
              <span className="muted">{seat.key}</span>
            </div>
            {seat.cards.length > 0 ? <Cards cards={seat.cards} /> : <span className="muted">карт в файле нет</span>}
          </div>
        ))}
      </div>
      {details.seatsNote !== null && <p className="muted note">{details.seatsNote}</p>}

      <h3>Общие карты</h3>
      {details.boards.length === 0 && <p className="muted">Бордов в файле нет.</p>}
      {details.boards.map((board) => (
        <Row key={board.title} row={board} />
      ))}
      {details.secondRun !== null && <Row row={details.secondRun} />}
      {details.rabbit.map((row) => (
        <Row key={row.title} row={row} />
      ))}

      {details.voided.length > 0 && (
        <>
          <h3>Аннулированные попытки</h3>
          {details.voided.map((attempt) => (
            <div className="voided" key={attempt.title}>
              <p>
                <b>{attempt.title}</b>: {attempt.note}
              </p>
              <Values rows={attempt.rows} />
            </div>
          ))}
        </>
      )}

      <h3>Хэши и ключи</h3>
      <Values rows={details.hashes} />

      {details.deck !== null && (
        <>
          <h3>Пересчитанная колода</h3>
          <p className="muted note">Карты по порядку сдачи, с первой.</p>
          <Cards cards={details.deck} small />
        </>
      )}
    </div>
  );
}

function Row({ row }: { row: CardsView }) {
  return (
    <div className="board">
      <span className="board-title">{row.title}</span>
      {row.cards.length > 0 && <Cards cards={row.cards} />}
      {row.note !== null && <span className="muted">{row.note}</span>}
    </div>
  );
}

function Cards({ cards, small = false }: { cards: CardView[]; small?: boolean }) {
  return (
    <span className={small ? 'cards cards-small' : 'cards'}>
      {cards.map((card, index) => (
        <span key={index} className={card.red ? 'card card-red' : 'card'} title={card.text}>
          {card.rank}
          {card.suit}
        </span>
      ))}
    </span>
  );
}

function Values({ rows }: { rows: ValueRow[] }) {
  return (
    <dl className="values">
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
