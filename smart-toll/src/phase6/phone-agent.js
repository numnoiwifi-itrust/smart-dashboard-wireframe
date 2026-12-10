// Phase 6 — Phone side of the Companion app (runs in the Companion APK WebView).
//
//  - pairs from the QR deep link (secret kept in the host secret store);
//  - receives ALLOWLISTED notification events drained from the native listener queue, drops OTP /
//    credential messages, parses them ON THE PHONE and queues only parsed records (no raw text);
//  - flushes the offline queue to the Box over the host LAN bridge with backoff; duplicates are
//    suppressed on the phone (digest) and again on the Box (engine dedup).

import { parseNotification } from '../phase4/parsers/notification-parser.js';
import { looksSensitive } from '../phase4/parsers/text-utils.js';
import { CompanionOutbox, HostBridgeTransport } from '../phase5/companion-sync.js';
import { DEFAULT_ALLOWLIST } from '../phase5/notification-access.js';
import { createPairKey, decodePairingLink, deriveDeviceSecret } from './pairing.js';

const PAIR_KEY = 'companion-pairing'; // JSON {v:2, deviceId, address, boxId, expiresAt, deviceSecret, pub} (QR secret is not kept)
const STATS_KEY = 'dashx.smarttoll.phone-agent.v1';

export class PhoneAgent {
  /**
   * @param {{storage:any, secrets:any, bridge:{send:(address:string, envelope:string)=>Promise<any>}, allowlist?:Array, now?:()=>number}} o
   */
  constructor({ storage, secrets, bridge, allowlist = DEFAULT_ALLOWLIST, now = () => Date.now() }) {
    this.storage = storage;
    this.secrets = secrets;
    this.bridge = bridge;
    this.allowlist = allowlist.map((a) => ({ ...a }));
    this.now = now;
    this.pairing = null;
    this.outbox = null;
    this.stats = { received: 0, queued: 0, dropped: {}, ignored: {}, duplicates: 0, lastRecordAt: null };
  }

  async load() {
    try {
      const raw = await this.storage.getItem(STATS_KEY);
      if (raw) this.stats = { ...this.stats, ...JSON.parse(raw) };
    } catch {
      /* fresh */
    }
    const raw = await this.secrets.get(PAIR_KEY);
    let saved = null;
    try {
      saved = raw ? JSON.parse(raw) : null;
    } catch {
      saved = null; // pre-r4 test builds stored the raw link: that pairing must be redone (v1 QR is no longer accepted)
    }
    if (saved?.v === 2) await this.#use(saved);
    return this;
  }

  async #use(saved) {
    this.pairing = { deviceId: saved.deviceId, address: saved.address, boxId: saved.boxId };
    // The pub travels with every envelope; the Box only needs it for the first (claiming) hello.
    const transport = new HostBridgeTransport({ send: (env) => this.bridge.send(saved.address, JSON.stringify({ ...JSON.parse(env), pub: saved.pub })) });
    const offer = { v: 1, boxId: saved.boxId, pairingSecret: saved.deviceSecret, expiresAt: saved.expiresAt };
    this.outbox = await new CompanionOutbox({ offer, deviceId: saved.deviceId, transport, storage: this.storage, now: this.now, storageKey: `dashx.smarttoll.companion-outbox.${saved.deviceId}` }).load();
  }

  /** From the QR deep link. Replaces an earlier pairing only when the new QR is valid; pending records move over. */
  async pair(link) {
    const p = decodePairingLink(link); // throws on a bad link: the current pairing stays as it is
    if (new Date(p.offer.expiresAt).getTime() < this.now()) throw new Error('pairing-expired');
    if (this.pairing?.deviceId === p.deviceId) return { ...(await this.flush({ force: true })), alreadyPaired: true };
    const key = await createPairKey();
    const saved = { v: 2, deviceId: p.deviceId, address: p.address, boxId: p.offer.boxId, expiresAt: p.offer.expiresAt, deviceSecret: await deriveDeviceSecret(key.privateJwk, p.boxPub, p.offer.pairingSecret), pub: key.publicRaw };
    const carried = this.outbox ? [...this.outbox.state.queue] : [];
    await this.secrets.set(PAIR_KEY, JSON.stringify(saved));
    await this.#use(saved);
    this.stats.revoked = false;
    await this.storage.setItem(STATS_KEY, JSON.stringify(this.stats));
    if (carried.length) await this.outbox.enqueue(carried);
    return this.flush({ force: true }); // hello -> Box asks the owner to approve
  }

  async unpair() {
    await this.secrets.set(PAIR_KEY, null);
    this.pairing = null;
    this.outbox = null;
  }

  /** Native listener only forwards these packages. */
  packageFilter() {
    return this.allowlist.filter((a) => a.enabled).map((a) => a.packageName);
  }

  #count(bucket, reason) {
    this.stats[bucket][reason] = (this.stats[bucket][reason] ?? 0) + 1;
  }

  /** @param {Array<{packageName:string, appName?:string, title?:string, text?:string, postedAt?:string}>} events */
  async processNotifications(events) {
    const records = [];
    for (const ev of events) {
      this.stats.received++;
      const app = this.allowlist.find((a) => a.packageName === ev.packageName && a.enabled);
      if (!app) { this.#count('dropped', 'package-not-allowlisted'); continue; }
      if (looksSensitive(`${ev.title ?? ''} ${ev.text ?? ''}`)) { this.#count('dropped', 'otp-or-credential'); continue; }
      const p = parseNotification({ ...ev, channel: 'app' }, { extraSources: [{ provider: app.provider, packages: [app.packageName], appNames: [app.appName], keywords: [] }] });
      if (!p.accepted) { this.#count('ignored', p.reason); continue; }
      records.push(p.record);
      this.stats.lastRecordAt = new Date(this.now()).toISOString();
    }
    let q = { queued: this.outbox?.pending() ?? 0, skippedDuplicates: 0 };
    if (records.length && this.outbox) q = await this.outbox.enqueue(records);
    this.stats.queued += records.length - (q.skippedDuplicates ?? 0);
    this.stats.duplicates += q.skippedDuplicates ?? 0;
    await this.storage.setItem(STATS_KEY, JSON.stringify(this.stats));
    return { parsed: records.length, duplicates: q.skippedDuplicates ?? 0, pending: this.outbox?.pending() ?? records.length, paired: !!this.outbox };
  }

  async flush(opts) {
    if (!this.outbox) return { sent: 0, pending: 0, paired: false };
    const r = await this.outbox.flush(opts);
    // A paired phone that the Box no longer knows (owner pressed revoke) must say so instead of "paired".
    if (this.outbox.state.pairedAt && (r.lastError === 'unknown-device' || r.lastError === 'rejected')) {
      this.stats.revoked = true;
      await this.storage.setItem(STATS_KEY, JSON.stringify(this.stats));
    }
    return { ...r, paired: this.#paired(), revoked: !!this.stats.revoked };
  }

  #paired() {
    return !!this.outbox?.state.pairedAt && !this.stats.revoked;
  }

  status() {
    return {
      paired: this.#paired(),
      revoked: !!this.stats.revoked,
      pairing: this.pairing ? { deviceId: this.pairing.deviceId, address: this.pairing.address } : null,
      pending: this.outbox?.pending() ?? 0,
      lastSentAt: this.outbox?.state.lastSentAt ?? null,
      lastError: this.outbox?.state.lastError ?? null,
      nextTryAt: this.outbox?.state.nextTryAt || null,
      stats: JSON.parse(JSON.stringify(this.stats)),
      allowlist: this.allowlist.map(({ provider, packageName, appName, enabled, packageVerified }) => ({ provider, packageName, appName, enabled, packageVerified })),
    };
  }
}
