import { argon2id } from '@noble/hashes/argon2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import crypto from 'node:crypto';
import { COMMON_BREACHED_PASSWORDS } from '../shared/domain.ts';

// Ephemeral fallback only for local development when env vars are unset
const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);
const EPHEMERAL_FIELD_KEY = crypto.randomBytes(32);

function getSessionSecret(): Uint8Array {
  const envSecret = process.env['SESSION_SECRET'];
  if (envSecret && envSecret.length >= 16) {
    return sha256(new TextEncoder().encode(envSecret));
  }
  return EPHEMERAL_SESSION_KEY;
}

function getFieldKey(): Buffer {
  const envKey = process.env['FIELD_ENCRYPTION_KEY'];
  if (envKey && envKey.length >= 16) {
    return Buffer.from(sha256(new TextEncoder().encode(envKey)));
  }
  // Derive deterministic fallback from SESSION_SECRET if provided, else ephemeral
  const sess = process.env['SESSION_SECRET'];
  if (sess && sess.length >= 16) {
    return Buffer.from(sha256(new TextEncoder().encode(`field:${sess}`)));
  }
  return Buffer.from(EPHEMERAL_FIELD_KEY);
}

export function hashPasswordArgon2id(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = argon2id(new TextEncoder().encode(password), salt, {
    t: 2,
    m: 19456, // OWASP minimum recommended Argon2id (19 MiB)
    p: 1,
    dkLen: 32,
  });
  return `argon2id$2$19456$1$${bytesToHex(salt)}$${bytesToHex(hash)}`;
}

export function verifyPasswordArgon2id(password: string, stored: string): boolean {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'argon2id') return false;
    const t = Number(parts[1]);
    const m = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = hexToBytes(parts[4]);
    const expected = hexToBytes(parts[5]);
    const actual = argon2id(new TextEncoder().encode(password), salt, {
      t,
      m,
      p,
      dkLen: expected.length,
    });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validateNewPassword(password: string): { ok: boolean; error?: string } {
  if (password.length < 8) return { ok: false, error: 'Login code must be at least 8 characters.' };
  if (COMMON_BREACHED_PASSWORDS.has(password.toLowerCase())) {
    return { ok: false, error: 'Login code appears in common breach lists.' };
  }
  const hasLetter = /[A-Za-z]/.test(password);
  const hasDigitOrSymbol = /[0-9]|[^A-Za-z0-9]/.test(password);
  if (!hasLetter || !hasDigitOrSymbol) {
    return { ok: false, error: 'Login code must include letters and at least one number or symbol.' };
  }
  return { ok: true };
}

export function encryptField(plaintext: string): string {
  const key = getFieldKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptField(ciphertext: string): string {
  if (!ciphertext || !ciphertext.startsWith('v1:')) return ciphertext;
  try {
    const [, ivB64, tagB64, dataB64] = ciphertext.split(':');
    const key = getFieldKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '[Encrypted]';
  }
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export interface AccessTokenPayload {
  sub: number; // userId
  sid: number; // sessionId
  role: string;
  dept: string;
  exp: number; // unix ms
}

export function signAccessToken(payload: Omit<AccessTokenPayload, 'exp'>, ttlMs = 15 * 60 * 1000): string {
  const full: AccessTokenPayload = { ...payload, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AccessTokenPayload;
    if (!parsed.sub || !parsed.sid || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function signFileDownloadToken(fileId: number, userId: number, ttlMs = 5 * 60 * 1000): string {
  const exp = Date.now() + ttlMs;
  const payload = `${fileId}:${userId}:${exp}`;
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyFileDownloadToken(fileId: number, userId: number, token: string): boolean {
  try {
    const [expStr, sig] = token.split('.');
    const exp = Number(expStr);
    if (!exp || exp < Date.now() || !sig) return false;
    const payload = `${fileId}:${userId}:${exp}`;
    const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function computeAuditHash(prevHash: string, entry: Record<string, unknown>): string {
  return sha256Hex(`${prevHash}|${JSON.stringify(entry)}`);
}
