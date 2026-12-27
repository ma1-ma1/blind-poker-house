import { useRef } from 'react';
import { ALL_GAMES, MAX_STEPS, asksOrder, dropStep, gameNote, gameTitle, pressGame, type SettingsForm } from '../table/state';

type Games = Pick<SettingsForm, 'games' | 'mode'>;

/**
 * The games of a table and which comes next: on the front door and in the host's settings. In turn, the games are a row
 * in the order they are played: a press on a game's button puts it at the end, as many times as it is pressed, and a
 * press on it in the row takes it out (stage D9). Where the button chooses, a press puts a game in or takes it out.
 */
export function GamesField({ value, onChange, id, note = null }: { value: Games; onChange: (value: Games) => void; id: string; note?: string | null }) {
  const { games, mode } = value;
  const inTurn = mode === 'sequence';
  const full = inTurn && games.length >= MAX_STEPS;
  const row = useRef<HTMLOListElement>(null);
  const drop = (at: number) => {
    onChange({ ...value, games: dropStep(games, at) });
    // The last of the row leaves with the focus in it: it stays in the row, for whoever goes by the keyboard.
    if (at === games.length - 1) row.current?.querySelectorAll('button')[at - 1]?.focus({ preventScroll: true });
  };
  return (
    <fieldset className="door-group door-games">
      <legend>Игры</legend>
      <div className="door-chips">
        {ALL_GAMES.map((game) => {
          const times = games.filter((one) => one === game).length;
          return (
            <button
              key={game}
              type="button"
              className={`door-chip ${inTurn ? 'door-chip-add' : ''} ${times > 0 ? 'door-chip-in' : ''}`}
              {...(inTurn ? { 'aria-label': `Добавить в очередь: ${gameTitle(game)}, ${gameNote(game)}`, disabled: full } : { 'aria-pressed': times > 0 })}
              onClick={() => onChange({ ...value, games: pressGame(games, mode, game) })}
            >
              <b>{gameTitle(game)}</b>
              <small>{gameNote(game)}</small>
              {inTurn && (
                <span className="door-mark" aria-hidden="true">
                  {times > 0 ? times : '+'}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {inTurn && games.length > 0 && (
        <div className="door-field door-queue">
          <span id={`${id}-row`}>{games.length > 1 ? 'Очередь: по раздаче на каждую, потом сначала' : 'Очередь'}</span>
          <ol className="door-queue-row" ref={row} aria-labelledby={`${id}-row`}>
            {games.map((game, at) => (
              <li key={at}>
                <button type="button" className="door-queue-one" aria-label={`Убрать из очереди: ${gameTitle(game)}, место ${at + 1}`} onClick={() => drop(at)}>
                  {gameTitle(game)}
                  <svg viewBox="0 0 10 10" aria-hidden="true">
                    <path d="m2 2 6 6M8 2 2 8" />
                  </svg>
                </button>
              </li>
            ))}
          </ol>
          {full && <p className="door-note-line">Больше {MAX_STEPS} раздач в очередь не помещается.</p>}
        </div>
      )}
      {asksOrder(value) && (
        <div className="door-field door-order">
          <span id={`${id}-mode`}>Какая игра следующая</span>
          <div className="door-seg" role="group" aria-labelledby={`${id}-mode`}>
            <button type="button" aria-pressed={inTurn} onClick={() => onChange({ ...value, mode: 'sequence' })}>
              По очереди
            </button>
            <button type="button" aria-pressed={!inTurn} onClick={() => onChange({ ...value, mode: 'dealers-choice' })}>
              Выбирает баттон
            </button>
          </div>
        </div>
      )}
      {games.length === 0 && <p className="door-hint-line">Выберите хотя бы одну игру.</p>}
      {note !== null && <p className="door-note-line">{note}</p>}
    </fieldset>
  );
}
