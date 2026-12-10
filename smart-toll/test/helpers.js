import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TollEngine } from '../src/index.js';

export const fixture = (name) => readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8');

/** Controllable clock (ISO strings). */
export function makeClock(start = '2026-12-09T10:00:00+07:00') {
  let t = new Date(start).getTime();
  const clock = () => new Date(t).toISOString();
  clock.set = (iso) => (t = new Date(iso).getTime());
  clock.advanceDays = (d) => (t += d * 86400000);
  return clock;
}

export async function newEngine(opts = {}) {
  const clock = opts.clock ?? makeClock();
  const engine = await new TollEngine({ clock, ...opts }).load();
  return { engine, clock };
}

/** Fake window.localStorage */
export class FakeLocalStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
}
