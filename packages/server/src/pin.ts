/**
 * Pins: only a slow salted hash is kept. scrypt with N = 2^14, r = 8, p = 1
 * takes tens of milliseconds a try, and a per-player salt means every pin is
 * attacked on its own.
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const PIN_PATTERN = /^\d{4,12}$/;
const N = 16384;
const R = 8;
const P = 1;
const LENGTH = 32;

function derive(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, Buffer.from(salt, 'hex'), LENGTH, { N, r: R, p: P }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPin(pin: string): Promise<{ salt: string; pinHash: string }> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(pin, salt);
  return { salt, pinHash: `scrypt$${N}$${R}$${P}$${key.toString('hex')}` };
}

export async function checkPin(pin: string, salt: string, pinHash: string): Promise<boolean> {
  const expected = Buffer.from(pinHash.split('$')[4] ?? '', 'hex');
  const key = await derive(pin, salt);
  return expected.length === key.length && timingSafeEqual(expected, key);
}
