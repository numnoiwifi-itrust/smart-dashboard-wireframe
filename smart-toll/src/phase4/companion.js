// Phase 4 — Smartphone Companion -> Android Box sync (design + reference implementation).
//
// Why: official-app notifications (EXAT Portal, MFlowThai, LINE @mflowthai) arrive on the owner's
// phone, while Dash X runs on the in-car Android box. The phone parses them ON THE PHONE and sends
// only normalized toll records to the box.
//
// Security model (no public backend, no cloud relay):
//   - Pairing: the box shows a QR with { boxId, pairingSecret (32 random bytes), expiresAt }. The owner
//     scans it on the phone. Nothing is registered anywhere else.
//   - Key: HKDF-SHA256(pairingSecret, salt = boxId, info = "dashx-smarttoll-companion-v1") -> AES-256-GCM.
//   - Envelope: { v, deviceId, seq, sentAt, iv, ct }. The box rejects unknown devices, replays
//     (seq must increase), stale messages (> 24 h) and oversized payloads.
//   - Payload: parsed records only (no raw notification text, no credentials, no OTP).
//   - Transport is the host's choice on the local link (Wi-Fi Direct / LAN / Bluetooth); the engine
//     never opens ports or firewalls.

const enc = new TextEncoder();
const dec = new TextDecoder();
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error('WebCrypto not available');
  return globalThis.crypto.subtle;
};

export const COMPANION_VERSION = 1;
export const MAX_ENVELOPE_BYTES = 256 * 1024;
export const MAX_AGE_MS = 24 * 3600e3;
const FORBIDDEN_KEYS = /"(text|rawText|body|password|otp|token|accessToken|refreshToken|cookie|handle)"\s*:/i;

async function deriveKey(secretB64u, boxId) {
  const base = await subtle().importKey('raw', unb64u(secretB64u), 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(boxId), info: enc.encode('dashx-smarttoll-companion-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Box side: create a pairing offer to show as a QR code (expires in 10 minutes by default). */
export function createPairingOffer({ boxId, now = Date.now(), ttlMs = 10 * 60e3 } = {}) {
  if (!boxId) throw new TypeError('boxId required');
  const secret = new Uint8Array(32);
  globalThis.crypto.getRandomValues(secret);
  return { v: COMPANION_VERSION, boxId, pairingSecret: b64u(secret), expiresAt: new Date(now + ttlMs).toISOString() };
}

/** Phone side. */
export class CompanionSender {
  /** `paired:true` = this phone already completed pairing earlier (offer expiry only limits FIRST use). */
  constructor({ offer, deviceId, now = () => Date.now(), paired = false }) {
    if (!paired && new Date(offer.expiresAt).getTime() < now()) throw new Error('pairing offer expired');
    this.offer = offer;
    this.deviceId = deviceId;
    this.now = now;
    this.seq = 0;
    this.keyP = deriveKey(offer.pairingSecret, offer.boxId);
  }
  /** @param {object[]} records parsed records (notification-parser output) */
  async seal(records) {
    const clean = records.map(({ digest, ...r }) => ({ ...r, digest })); // digest is one-way; raw text never present
    const json = JSON.stringify({ records: clean });
    if (FORBIDDEN_KEYS.test(json)) throw new Error('companion payload must not carry raw text or credentials');
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    this.seq += 1;
    const header = { v: COMPANION_VERSION, deviceId: this.deviceId, seq: this.seq, sentAt: new Date(this.now()).toISOString() };
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(JSON.stringify(header)) }, await this.keyP, enc.encode(json)));
    const env = JSON.stringify({ ...header, iv: b64u(iv), ct: b64u(ct) });
    if (env.length > MAX_ENVELOPE_BYTES) throw new RangeError('companion envelope too large');
    return env;
  }
}

/** Box side. */
export class CompanionReceiver {
  constructor({ offer, now = () => Date.now() }) {
    this.offer = offer;
    this.now = now;
    this.keyP = deriveKey(offer.pairingSecret, offer.boxId);
    this.devices = new Map(); // deviceId -> { lastSeq, pairedAt }
  }
  /** Owner confirmed the phone on the box screen. */
  approveDevice(deviceId) {
    this.devices.set(deviceId, { lastSeq: 0, pairedAt: new Date(this.now()).toISOString() });
  }
  revokeDevice(deviceId) {
    this.devices.delete(deviceId);
  }
  async open(envelope) {
    if (typeof envelope !== 'string' || envelope.length > MAX_ENVELOPE_BYTES) throw new RangeError('bad envelope size');
    const e = JSON.parse(envelope);
    if (e.v !== COMPANION_VERSION) throw new Error('unsupported companion version');
    const dev = this.devices.get(e.deviceId);
    if (!dev) throw new Error('unknown device (not paired)');
    // Authenticate FIRST (r4): an unauthenticated sender learns nothing from seq/age errors.
    const header = { v: e.v, deviceId: e.deviceId, seq: e.seq, sentAt: e.sentAt };
    let pt;
    try {
      pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64u(e.iv), additionalData: enc.encode(JSON.stringify(header)) }, await this.keyP, unb64u(e.ct));
    } catch {
      throw new Error('authentication failed');
    }
    if (!(e.seq > dev.lastSeq)) throw new Error('replayed or out-of-order message');
    if (Math.abs(this.now() - new Date(e.sentAt).getTime()) > MAX_AGE_MS) throw new Error('stale message');
    dev.lastSeq = e.seq;
    const body = JSON.parse(dec.decode(pt));
    if (!Array.isArray(body.records)) throw new Error('bad payload');
    return { deviceId: e.deviceId, seq: e.seq, records: body.records };
  }
}
