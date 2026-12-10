// Phase 6 — Companion pairing that survives app close / device restart, with owner approval on the Box.
//
//  1. Box: hub.createPairing({ address }) -> link "dashxcompanion://pair#<b64url JSON>" shown as a QR on
//     the Box screen. The phone's camera (or Google Lens) opens the Companion app through the deep link.
//     The QR carries a one-time 32-byte secret, the device id the Box assigned, and the Box LAN address.
//  2. Phone: sends a sealed hello. The Box decrypts it (proves the phone saw the QR) and shows
//     "approve this phone?". Nothing is ingested until the owner approves on the Box.
//  3. The offer can be claimed by ONE phone, only before it expires (10 min). Later messages from the
//     paired phone keep working after expiry; replay protection (seq) is persisted across restarts.
//  4. Link v2 (r4, after the emulator found that a photographed QR could impersonate the paired phone):
//     the QR also carries the Box's one-time ECDH P-256 public key. The phone makes its own key pair and
//     sends its public key with the hello. Both sides derive the DEVICE key =
//     HKDF(ECDH(phone, box), salt = QR secret). The Box keeps only that device key after the first valid
//     hello and deletes the QR secret + its private key, so the QR is worthless afterwards: someone who
//     copied it can neither send as the paired phone nor read its traffic.
// Secrets are kept in the host's secret store (Android Keystore-backed on device), never in plain storage.

import { CompanionReceiver, createPairingOffer } from '../phase4/companion.js';

export const PAIR_SCHEME = 'dashxcompanion://pair#';
const META_KEY = 'dashx.smarttoll.pairing-hub.v1';
const SECRET_PREFIX = 'pairing-secret:'; // QR secret while offered, DEVICE key once claimed
const BOXKEY_PREFIX = 'pairing-boxkey:'; // Box ECDH private key, deleted when the offer is claimed

const b64u = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)));


const SUB = () => globalThis.crypto.subtle;
const b64uBytes = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const bytesB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

/** New ECDH key pair: { privateJwk, publicRaw(b64u) }. */
export async function createPairKey() {
  const kp = await SUB().generateKey(ECDH, true, ['deriveBits']);
  return { privateJwk: await SUB().exportKey('jwk', kp.privateKey), publicRaw: b64uBytes(new Uint8Array(await SUB().exportKey('raw', kp.publicKey))) };
}

/** Device key (b64u, 32 bytes) = HKDF-SHA256(ECDH(own private, peer public), salt = QR secret). */
export async function deriveDeviceSecret(privateJwk, peerPublicRaw, pairingSecret) {
  const priv = await SUB().importKey('jwk', privateJwk, ECDH, false, ['deriveBits']);
  const pub = await SUB().importKey('raw', bytesB64u(peerPublicRaw), ECDH, false, []);
  const shared = new Uint8Array(await SUB().deriveBits({ name: 'ECDH', public: pub }, priv, 256));
  const ikm = await SUB().importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const bits = await SUB().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: bytesB64u(pairingSecret), info: new TextEncoder().encode('dashx-companion-bind-v2') }, ikm, 256);
  return b64uBytes(new Uint8Array(bits));
}

export function encodePairingLink({ offer, deviceId, address, boxPub }) {
  return PAIR_SCHEME + b64u(JSON.stringify({ v: 2, offer, deviceId, address, boxPub }));
}

export function decodePairingLink(link) {
  const s = String(link ?? '').trim();
  const i = s.indexOf('#');
  if (!s.startsWith('dashxcompanion://pair') || i < 0) throw new Error('not a Dash X pairing link');
  let p;
  try {
    p = JSON.parse(unb64u(s.slice(i + 1)));
  } catch {
    throw new Error('invalid pairing link');
  }
  if (p?.v !== 2 || !p.offer?.pairingSecret || !p.offer?.boxId || !p.deviceId || !p.boxPub) throw new Error('invalid pairing link');
  if (p.address && !isPrivateAddress(p.address)) throw new Error('box address must be on the local network');
  return p;
}

/** host:port must be a private (RFC 1918 / link-local / loopback) IPv4 address — never a public host. */
export function isPrivateAddress(address) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{2,5})$/.exec(String(address));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

export class PairingHub {
  /**
   * @param {{boxId:string, syncEngine:any, storage:any, secrets:{get:(k:string)=>Promise<string|null>|string|null, set:(k:string,v:string|null)=>any}, now?:()=>number}} o
   */
  constructor({ boxId, syncEngine, storage, secrets, now = () => Date.now() }) {
    this.boxId = boxId;
    this.syncEngine = syncEngine;
    this.storage = storage;
    this.secrets = secrets;
    this.now = now;
    this.devices = new Map(); // deviceId -> meta {label, state, expiresAt, lastSeq, lastSeenAt, received, pairedAt}
    this.receivers = new Map();
  }

  async load() {
    try {
      const raw = await this.storage.getItem(META_KEY);
      if (raw) for (const d of JSON.parse(raw)) this.devices.set(d.deviceId, d);
    } catch {
      /* start empty */
    }
    return this;
  }
  async #save() {
    await this.storage.setItem(META_KEY, JSON.stringify([...this.devices.values()]));
  }
  async #receiver(deviceId, secretOverride = null) {
    if (!secretOverride && this.receivers.has(deviceId)) return this.receivers.get(deviceId);
    const d = this.devices.get(deviceId);
    const secret = secretOverride ?? (d && (await this.secrets.get(SECRET_PREFIX + deviceId)));
    if (!secret) return null;
    const r = new CompanionReceiver({ offer: { v: 1, boxId: d.offerBoxId, pairingSecret: secret, expiresAt: d.expiresAt }, now: this.now });
    r.approveDevice(deviceId); // crypto slot only; owner approval is tracked separately in d.state
    r.devices.get(deviceId).lastSeq = d.lastSeq ?? 0;
    if (!secretOverride) this.receivers.set(deviceId, r);
    return r;
  }

  /** New one-time pairing for the next phone. Returns the link to show as a QR. */
  async createPairing({ address, label = '', ttlMs = 10 * 60e3 } = {}) {
    if (address && !isPrivateAddress(address)) throw new Error('box address must be on the local network');
    const rand = new Uint8Array(6);
    globalThis.crypto.getRandomValues(rand);
    const deviceId = `phone-${[...rand].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    const offer = createPairingOffer({ boxId: `${this.boxId}:${deviceId}`, now: this.now(), ttlMs });
    const key = await createPairKey();
    await this.secrets.set(SECRET_PREFIX + deviceId, offer.pairingSecret);
    await this.secrets.set(BOXKEY_PREFIX + deviceId, JSON.stringify(key.privateJwk));
    this.devices.set(deviceId, { deviceId, label, state: 'offered', offerBoxId: offer.boxId, expiresAt: offer.expiresAt, lastSeq: 0, lastSeenAt: null, received: 0, pairedAt: null });
    await this.#save();
    return { deviceId, link: encodePairingLink({ offer, deviceId, address, boxPub: key.publicRaw }), expiresAt: offer.expiresAt };
  }

  async approve(deviceId) {
    const d = this.devices.get(deviceId);
    if (!d || d.state !== 'awaiting-approval') throw new Error('no phone is waiting for approval with this id');
    d.state = 'paired';
    d.pairedAt = new Date(this.now()).toISOString();
    await this.#save();
    return this.list();
  }

  async revoke(deviceId) {
    this.devices.delete(deviceId);
    this.receivers.delete(deviceId);
    await this.secrets.set(SECRET_PREFIX + deviceId, null);
    await this.secrets.set(BOXKEY_PREFIX + deviceId, null);
    await this.#save();
    return this.list();
  }

  /** Remove offers nobody claimed before they expired. */
  async purgeExpired() {
    for (const d of [...this.devices.values()]) if (d.state === 'offered' && new Date(d.expiresAt).getTime() < this.now()) await this.revoke(d.deviceId);
  }

  list() {
    return [...this.devices.values()].map(({ offerBoxId, ...d }) => ({ ...d }));
  }

  /** Envelope from the transport -> ack. Never throws. */
  async receive(envelope) {
    let deviceId, phonePub;
    try {
      ({ deviceId, pub: phonePub } = JSON.parse(envelope));
    } catch {
      return { ok: false, error: 'bad-envelope', transient: false };
    }
    const d = this.devices.get(deviceId);
    if (!d) return { ok: false, error: 'unknown-device', transient: false };
    if (d.state === 'offered' && new Date(d.expiresAt).getTime() < this.now()) return { ok: false, error: 'pairing-expired', transient: false };
    const claiming = d.state === 'offered';
    let r;
    let deviceSecret = null;
    if (claiming) {
      // First contact: the key is bound to the phone's own ECDH key. Nothing is cached until it verifies.
      const boxKey = await this.secrets.get(BOXKEY_PREFIX + deviceId);
      const qrSecret = await this.secrets.get(SECRET_PREFIX + deviceId);
      if (!boxKey || !qrSecret || typeof phonePub !== 'string') return { ok: false, error: 'rejected', transient: false };
      try {
        deviceSecret = await deriveDeviceSecret(JSON.parse(boxKey), phonePub, qrSecret);
      } catch {
        return { ok: false, error: 'rejected', transient: false };
      }
      r = await this.#receiver(deviceId, deviceSecret);
    } else {
      r = await this.#receiver(deviceId);
    }
    if (!r) return { ok: false, error: 'unknown-device', transient: false };
    let opened;
    try {
      opened = await r.open(envelope);
    } catch (e) {
      return { ok: false, error: /replay/.test(e.message) ? 'replayed' : /stale/.test(e.message) ? 'stale' : 'rejected', transient: false };
    }
    d.lastSeq = opened.seq;
    d.lastSeenAt = new Date(this.now()).toISOString();
    if (claiming) {
      // The first valid hello claims the offer: keep only the device key; the QR secret and the Box private
      // key are deleted, so a copied QR can no longer produce a valid message.
      await this.secrets.set(SECRET_PREFIX + deviceId, deviceSecret);
      await this.secrets.set(BOXKEY_PREFIX + deviceId, null);
      this.receivers.set(deviceId, r);
      d.state = 'awaiting-approval';
      d.bound = true;
    }
    if (d.state !== 'paired') {
      await this.#save();
      return { ok: false, error: 'awaiting-owner-approval', transient: true };
    }
    let result = null;
    if (opened.records.length) result = await this.syncEngine.ingestCompanion(opened);
    d.received += opened.records.length;
    await this.#save();
    return { ok: true, seq: opened.seq, result };
  }
}
