/**
 * One thread for the shares of all-in run-outs (equity-worker), shared by every table. Where it cannot run — no built
 * worker, a thread that fails — the shares are worked out on the main thread, as before: the show waits, nothing else.
 * A hand whose shares cannot be worked out at all has none: the show goes on without percents, the server goes on.
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { runoutEquity, type HandState } from '@bph/engine';

export type RunoutShares = ReturnType<typeof runoutEquity>;

/** The built worker beside this file; under the tests, its source (Node strips the types). */
function workerFile(): URL | null {
  for (const name of ['./equity-worker.js', './equity-worker.ts']) {
    const url = new URL(name, import.meta.url);
    if (existsSync(fileURLToPath(url))) return url;
  }
  return null;
}

interface Waiting {
  state: HandState;
  seed: number;
  resolve: (steps: RunoutShares) => void;
}

export class EquityWorker {
  private worker: Worker | null = null;
  private broken: boolean;
  private next = 1;
  private readonly waiting = new Map<number, Waiting>();

  constructor(
    private readonly file: URL | null = workerFile(),
    private readonly log: (message: string, error?: unknown) => void = () => {},
  ) {
    this.broken = file === null || !existsSync(fileURLToPath(file));
  }

  /** Where the shares are worked out now. */
  get kind(): 'thread' | 'inline' {
    return this.broken ? 'inline' : 'thread';
  }

  compute(state: HandState, seed: number): Promise<RunoutShares> {
    const worker = this.start();
    // On the main thread, after what is being sent now has gone, as before the thread.
    if (worker === null) return new Promise((resolve) => setImmediate(() => resolve(this.here(state, seed))));
    return new Promise((resolve) => {
      const id = this.next;
      this.next += 1;
      this.waiting.set(id, { state, seed, resolve });
      worker.postMessage({ id, state, seed });
    });
  }

  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    this.broken = true;
    this.settleInline();
    if (worker !== null) await worker.terminate();
  }

  private start(): Worker | null {
    if (this.broken || this.file === null) return null;
    if (this.worker !== null) return this.worker;
    const worker = new Worker(this.file);
    // The server's process does not wait for this thread to stop.
    worker.unref();
    worker.on('message', (message: { id: number; steps?: RunoutShares; error?: string }) => {
      const waiting = this.waiting.get(message.id);
      if (waiting === undefined) return;
      this.waiting.delete(message.id);
      if (message.steps !== undefined) waiting.resolve(message.steps);
      else waiting.resolve(this.here(waiting.state, waiting.seed));
    });
    worker.on('error', (error) => {
      this.log('equity worker failed: the shares are worked out on the main thread', error);
      this.broken = true;
      this.worker = null;
      this.settleInline();
    });
    worker.on('exit', () => {
      if (this.worker === worker) this.worker = null;
      this.settleInline();
    });
    this.worker = worker;
    return worker;
  }

  /** Whatever the thread did not answer is worked out here. */
  private settleInline(): void {
    for (const [id, waiting] of this.waiting) {
      this.waiting.delete(id);
      waiting.resolve(this.here(waiting.state, waiting.seed));
    }
  }

  /** The shares worked out on the main thread. An exception here would be nobody's to catch and would stop every table. */
  private here(state: HandState, seed: number): RunoutShares {
    try {
      return runoutEquity(state, seed);
    } catch (error) {
      this.log('the shares of a run-out cannot be worked out: it is shown without them', error);
      return [];
    }
  }
}
