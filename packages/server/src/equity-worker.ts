/**
 * The shares of an all-in run-out, worked out off the server's main thread (the list "for a chat on Opus", point 8):
 * 5-2 all in before the flop with many players takes up to two seconds, and the main thread serves every table.
 * A message is a hand and a seed; the answer is runoutEquity of them, or the error.
 */
import { parentPort } from 'node:worker_threads';
import { runoutEquity, type HandState } from '@bph/engine';

parentPort?.on('message', (message: { id: number; state: HandState; seed: number }) => {
  try {
    parentPort?.postMessage({ id: message.id, steps: runoutEquity(message.state, message.seed) });
  } catch (error) {
    parentPort?.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
  }
});
