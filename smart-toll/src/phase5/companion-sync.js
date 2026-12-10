// Phase 5 — Smartphone Companion Sync (prototype, separate from the main app, no public backend).
//
//   Phone (Android app / PWA)                         Android Box / Hybrid / PWA in the car
//   ─────────────────────────                         ─────────────────────────────────────
//   NotificationAccessManager / Share / Inbox         CompanionHub
//     -> CompanionOutbox.enqueue(records)               - one pairing (QR offer) per phone
//     -> persisted offline queue                        - owner approves each phone on the Box screen
//     -> flush() over a Transport with backoff  ───►    - AES-GCM open + replay protection (Phase 4)
//        (LAN / host bridge; optional E2E relay)        - ingest through SmartTollSyncEngine (dedup)
//                                                ◄───   - ack(seq) -> phone drops acked items
//
// Transports: LoopbackTransport (tests / same device), HostBridgeTransport (Android host sends over the
// local network or Nearby/Bluetooth). RelayTransport is an OPTIONAL end-to-end-encrypted cloud relay and
// is DISABLED by default: no backend is deployed in Phase 5 and the relay only ever sees ciphertext.
// Records are parsed fields only (no raw message text, no OTP, no credentials — enforced by seal()).

import { CompanionSender, CompanionReceiver, createPairingOffer } from '../phase4/companion.js';

const OUTBOX_KEY = 'dashx.smarttoll.companion-outbox.v1';
const HUB_KEY = 'dashx.smarttoll.companion-hub.v1';

export const DEFAULT_BACKOFF = Object.freeze({ baseMs: 2000, maxMs: 5 * 60e3, factor: 2 });
export const backoffMs = (attempt, p = DEFAULT_BACKOFF) => Math.min(p.maxMs, p.baseMs * p.factor ** Math.max(0, attempt - 1));

// ------------------------------------------------------------------ transports
export class LoopbackTransport {
  constructor(hub) {
    this.hub = hub;
    this.online = true;
  }
  async send(envelope) {
    if (!this.online) {
      const e = new Error('offline');
      e.transient = true;
      throw e;
    }
    return this.hub.receive(envelope);
  }
}

/** Android host sends the envelope to the Box (LAN / Nearby / Bluetooth). bridge.send(env) -> ack JSON. */
export class HostBridgeTransport {
  constructor(bridge) {
    this.bridge = bridge;
  }
  async send(envelope) {
    const r = await this.bridge.send(envelope);
    return typeof r === 'string' ? JSON.parse(r) : r;
  }
}

/**
 * Optional E2E relay. Disabled unless explicitly configured; no relay backend exists in this phase.
 * The engine never opens a network connection itself: the HOST supplies post(url, body) -> {ok,status,json()}.
 */
export class RelayTransport {
  constructor({ enabled = false, url = null, post = null } = {}) {
    this.enabled = enabled && !!url && typeof post === 'function';
    this.url = url;
    this.post = post;
  }
  async send(envelope) {
    if (!this.enabled) {
      const e = new Error('cloud relay is disabled (no backend in Phase 5)');
      e.code = 'E_RELAY_DISABLED';
      throw e;
    }
    if (!/^https:\/\//.test(this.url)) throw new Error('relay must be https');
    const res = await this.post(this.url, envelope); // ciphertext only
    if (!res.ok) {
      const e = new Error(`relay HTTP ${res.status}`);
      e.transient = res.status >= 500 || res.status === 429;
      throw e;
    }
    return res.json();
  }
}

// ------------------------------------------------------------------ phone side
export class CompanionOutbox {
  /** @param {{offer:object, deviceId:string, transport:object, storage?:any, now?:()=>number, maxItems?:number}} o */
  constructor({ offer, deviceId, transport, storage = null, now = () => Date.now(), maxItems = 500, storageKey = OUTBOX_KEY }) {
    this.offer = offer;
    this.deviceId = deviceId;
    this.sender = null; // created in load(): needs the persisted pairing state
    this.transport = transport;
    this.storage = storage;
    this.storageKey = storageKey;
    this.now = now;
    this.maxItems = maxItems;
    this.state = { queue: [], seq: 0, attempt: 0, nextTryAt: 0, lastSentAt: null, lastError: null, pairedAt: null, sentDigests: [] };
  }
  async load() {
    try {
      const raw = this.storage ? await this.storage.getItem(this.storageKey) : null;
      if (raw) this.state = { ...this.state, ...JSON.parse(raw) };
    } catch {
      /* start empty */
    }
    this.sender = new CompanionSender({ offer: this.offer, deviceId: this.deviceId, now: this.now, paired: !!this.state.pairedAt });
    this.sender.seq = this.state.seq; // keeps replay protection valid across app restarts
    return this;
  }
  async #save() {
    this.state.seq = this.sender.seq;
    if (this.storage) await this.storage.setItem(this.storageKey, JSON.stringify(this.state));
  }
  /** Queue parsed records (offline-safe). Oldest items are dropped only beyond maxItems. */
  async enqueue(records) {
    let skipped = 0;
    for (const r of records) {
      const dup = r.digest && (this.state.queue.some((q) => q.digest === r.digest) || this.state.sentDigests.includes(r.digest));
      if (dup) skipped++;
      else this.state.queue.push(r);
    }
    const overflow = this.state.queue.length - this.maxItems;
    if (overflow > 0) this.state.queue.splice(0, overflow);
    await this.#save();
    return { queued: this.state.queue.length, skippedDuplicates: skipped };
  }
  pending() {
    return this.state.queue.length;
  }
  /** Try to deliver the queue. Respects backoff unless force. Safe to call on every app resume / network change. */
  async flush({ force = false, batch = 50 } = {}) {
    if (!this.state.queue.length && this.state.pairedAt) return { sent: 0, pending: 0 };
    if (!force && this.now() < this.state.nextTryAt) return { sent: 0, pending: this.state.queue.length, waitMs: this.state.nextTryAt - this.now() };
    let sent = 0;
    try {
      do {
        const chunk = this.state.queue.slice(0, batch);
        const env = await this.sender.seal(chunk);
        const ack = await this.transport.send(env);
        if (!ack?.ok || ack.seq !== this.sender.seq) throw Object.assign(new Error(ack?.error ?? 'not acknowledged'), { transient: ack?.transient ?? true, code: ack?.error });
        this.state.queue.splice(0, chunk.length);
        this.state.pairedAt ??= new Date(this.now()).toISOString(); // first ack = pairing completed
        this.state.sentDigests = [...this.state.sentDigests, ...chunk.map((c) => c.digest).filter(Boolean)].slice(-1000);
        sent += chunk.length;
      } while (this.state.queue.length);
      this.state.attempt = 0;
      this.state.nextTryAt = 0;
      this.state.lastSentAt = new Date(this.now()).toISOString();
      this.state.lastError = null;
    } catch (e) {
      this.state.attempt += 1;
      this.state.nextTryAt = this.now() + backoffMs(this.state.attempt);
      this.state.lastError = e.code ?? (e.transient === false ? 'rejected' : 'offline');
      this.state.lastErrorMessage = String(e.message ?? '').slice(0, 120);
    }
    await this.#save();
    return { sent, pending: this.state.queue.length, attempt: this.state.attempt, nextTryAt: this.state.nextTryAt || null, lastError: this.state.lastError };
  }
}

// ------------------------------------------------------------------ box side
export class CompanionHub {
  /** @param {{boxId:string, syncEngine:any, storage?:any, now?:()=>number}} o */
  constructor({ boxId, syncEngine, storage = null, now = () => Date.now() }) {
    this.boxId = boxId;
    this.syncEngine = syncEngine;
    this.storage = storage;
    this.now = now;
    this.phones = new Map(); // deviceId -> { receiver, label, vehicles, approved, lastSeenAt, received }
  }
  /** New QR offer for one phone. The secret stays on the Box + that phone only. */
  createOffer({ deviceId, label = '', vehicles = [], ttlMs } = {}) {
    if (!deviceId) throw new TypeError('deviceId required');
    const offer = createPairingOffer({ boxId: `${this.boxId}:${deviceId}`, now: this.now(), ttlMs });
    const receiver = new CompanionReceiver({ offer, now: this.now });
    this.phones.set(deviceId, { receiver, label, vehicles, approved: false, lastSeenAt: null, received: 0 });
    return offer;
  }
  /** Owner confirmed the phone on the Box screen. */
  async approve(deviceId) {
    const p = this.phones.get(deviceId);
    if (!p) throw new Error('unknown device');
    p.receiver.approveDevice(deviceId);
    p.approved = true;
    await this.#save();
  }
  async revoke(deviceId) {
    this.phones.get(deviceId)?.receiver.revokeDevice(deviceId);
    this.phones.delete(deviceId);
    await this.#save();
  }
  async #save() {
    if (!this.storage) return;
    const meta = [...this.phones.entries()].map(([id, p]) => ({ deviceId: id, label: p.label, vehicles: p.vehicles, approved: p.approved, lastSeenAt: p.lastSeenAt, received: p.received })); // no secrets
    await this.storage.setItem(HUB_KEY, JSON.stringify(meta));
  }
  /** Envelope from a phone -> ack. Never throws to the transport. */
  async receive(envelope) {
    let deviceId;
    try {
      deviceId = JSON.parse(envelope).deviceId;
    } catch {
      return { ok: false, error: 'bad envelope', transient: false };
    }
    const p = this.phones.get(deviceId);
    if (!p?.approved) return { ok: false, error: 'device not paired', transient: false };
    try {
      const opened = await p.receiver.open(envelope);
      const result = await this.syncEngine.ingestCompanion(opened);
      p.lastSeenAt = new Date(this.now()).toISOString();
      p.received += opened.records.length;
      await this.#save();
      return { ok: true, seq: opened.seq, result };
    } catch (e) {
      return { ok: false, error: e.message, transient: false };
    }
  }
  devices() {
    return [...this.phones.entries()].map(([deviceId, p]) => ({ deviceId, label: p.label, vehicles: p.vehicles, approved: p.approved, lastSeenAt: p.lastSeenAt, received: p.received }));
  }
}
