import { describe, expect, it } from 'vitest';
import {
  computeAuditHash,
  decryptField,
  encryptField,
  hashPasswordArgon2id,
  signAccessToken,
  signFileDownloadToken,
  validateNewPassword,
  verifyAccessToken,
  verifyFileDownloadToken,
  verifyPasswordArgon2id,
} from '../src/server/crypto.ts';
import { evaluatePasswordStrength, validateQuickPin } from '../src/shared/domain.ts';

describe('Cryptography & Auth Security Primitives', () => {
  it('hashes and verifies passwords with Argon2id', () => {
    const pw = 'PeakBeverage#2026!';
    const hash = hashPasswordArgon2id(pw);
    expect(hash.startsWith('argon2id$')).toBe(true);
    expect(verifyPasswordArgon2id(pw, hash)).toBe(true);
    expect(verifyPasswordArgon2id('WrongPassword#2026', hash)).toBe(false);
  });

  it('rejects weak or breached codes and validates 8+ char login codes & 4-6 digit quick PINs', () => {
    expect(validateNewPassword('Short1!').ok).toBe(false);
    expect(validateNewPassword('123456789012').ok).toBe(false);
    expect(validateNewPassword('PeakBeverage1').ok).toBe(true);
    expect(validateNewPassword('Ozodbek26').ok).toBe(true);
    expect(evaluatePasswordStrength('password1234').valid).toBe(false);
    expect(evaluatePasswordStrength('PeakTashkent#2026').valid).toBe(true);

    expect(validateQuickPin('123').ok).toBe(false);
    expect(validateQuickPin('1234').ok).toBe(false);
    expect(validateQuickPin('0000').ok).toBe(false);
    expect(validateQuickPin('4829').ok).toBe(true);
    expect(validateQuickPin('739150').ok).toBe(true);
  });

  it('encrypts and decrypts sensitive HR/PII fields with AES-256-GCM', () => {
    const secret = '14500000 UZS · +998901234567';
    const enc = encryptField(secret);
    expect(enc.startsWith('v1:')).toBe(true);
    expect(enc).not.toContain('14500000');
    expect(decryptField(enc)).toBe(secret);

    // Tampered ciphertext returns safe placeholder
    const tampered = enc.slice(0, -4) + 'AAAA';
    expect(decryptField(tampered)).toBe('[Encrypted]');
  });

  it('signs and verifies HMAC access tokens and file download signatures', () => {
    const tok = signAccessToken({ sub: 7, sid: 42, role: 'qc', dept: 'quality' }, 60_000);
    const verified = verifyAccessToken(tok);
    expect(verified).not.toBeNull();
    expect(verified?.sub).toBe(7);
    expect(verified?.role).toBe('qc');
    expect(verifyAccessToken(`${tok}x`)).toBeNull();

    const sig = signFileDownloadToken(99, 7, 60_000);
    expect(verifyFileDownloadToken(99, 7, sig)).toBe(true);
    expect(verifyFileDownloadToken(100, 7, sig)).toBe(false);
    expect(verifyFileDownloadToken(99, 8, sig)).toBe(false);
  });

  it('detects tampering in hash-chained audit logs', () => {
    const h1 = computeAuditHash('GENESIS_PEAK_FACTORY_OS_2026', { seq: 1, action: 'LOGIN' });
    const h2 = computeAuditHash(h1, { seq: 2, action: 'BATCH_RELEASED' });
    const h2Tampered = computeAuditHash(h1, { seq: 2, action: 'BATCH_DELETED' });
    expect(h2).not.toBe(h2Tampered);
  });
});
