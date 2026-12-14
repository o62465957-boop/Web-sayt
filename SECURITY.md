# Security Architecture & Threat Model — PEAK FACTORY OS

## Security Controls

1. **Authentication & Credential Storage**
   - Passwords hashed with **Argon2id** (`@noble/hashes/argon2`: `t=2`, `m=19456`, `p=1`, 16-byte random salt).
   - Minimum password length **12 characters** with complexity check, breach-list check, and live strength meter. No password hints.
   - **WebAuthn / FIDO2 Passkeys** (`@simplewebauthn/server` & `@simplewebauthn/browser`) with `userVerification: 'required'` as primary sign-in. Biometrics stay strictly on the employee's device hardware enclave (Face ID, Touch ID, Windows Hello, Android biometrics); the server only stores public keys and signature counters.
   - **TOTP 2FA** (RFC 6238) + 10 one-time recovery codes (SHA-256 hashed). Mandatory 2FA or Passkey enforcement for `ceo` and `acc`.
   - **One-time 24-hour onboarding/recovery invite links** stored as SHA-256 hashes and invalidated immediately on use.

2. **Sessions, Step-Up & Lockout**
   - Short-lived HMAC-signed access tokens (15 min) + rotating refresh tokens (7 days) stored in `httpOnly`, `Secure`, `SameSite` cookies.
   - Per-user configurable **idle auto-lock** (default 5 minutes) plus server-side session revocation and "Sign out everywhere".
   - **5-minute Step-Up Verification** (`X-Step-Up-Token` / `peak_stepup` cookie) required for batch release, ledger posting & reversals, payroll accrual/disbursement, user/role management, bulk KPI import, retention updates, and record deletion.
   - **Rate Limiting & Progressive Lockout** per IP and per username backed by Redis (when configured) and PostgreSQL `auth_rate_limits`. Generic error messages prevent account enumeration.

3. **Authorization & Row-Level Isolation**
   - Server-side RBAC middleware (`requirePermission`) enforced on every REST endpoint and Socket.IO broadcast event (`emitDomainEvent` filters by target role/department/user).
   - Row-level checks enforce that employees only view letters, tasks, and notifications addressed to themselves or their department (unless `ceo`).

4. **Data Integrity & Encryption at Rest**
   - **AES-256-GCM** encryption at rest for HR salaries (`salaryEnc`) and candidate PII (`fullNameEnc`, `contactEnc`, `notesEnc`), TOTP secrets, and confidential fields.
   - **Immutable Double-Entry Ledger**: posted journal entries cannot be edited or deleted; corrections use reversing entries (`reversesEntryId`).
   - **Append-Only SHA-256 Hash-Chained Audit Log**: every row links to `prevHash`, verified continuously by `/api/audit`.

5. **Headers, Uploads & XSS Hardening**
   - Strict CSP (no inline scripts in production), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, CORS allowlist, CSRF origin/header verification.
   - File uploads enforce extension allowlist (`docx`, `doc`, `xlsx`, `csv`, `pdf`, `png`, `jpg`, `jpeg`), 10 MB cap, magic-byte inspection via `file-type`, UUID filenames outside web root (`.peak-uploads/`), and HMAC-signed short-lived download URLs.
   - All `.docx` and rich-text content is sanitized server-side (`sanitize-html`) and rendered via React DOM node mapping (no unsafe `innerHTML`).

---

## Threat Model Summary

| Threat | Impact | Mitigation |
| :--- | :--- | :--- |
| Credential stuffing / brute force | Unauthorized plant control | Argon2id + Redis/DB progressive lockout + generic 401 + WebAuthn passkeys + TOTP |
| Client-side role spoofing | Privilege escalation | All auth & RBAC enforced server-side on every REST route & Socket.IO room/event |
| Compromised device / unattended terminal | Fraudulent batch release or ledger edit | 5-min idle auto-lock + 5-min Step-Up auth for sensitive actions + Sign Out Everywhere |
| Financial / audit tampering | Undetected fraud | Immutable double-entry ledger (reversals only) + SHA-256 hash-chained append-only audit log |
| Malicious file upload (SVG/HTML/exe) | Stored XSS or server RCE | Extension + magic-byte validation (`file-type`), non-public upload path, `Content-Disposition: attachment`, signed URLs |
| Concurrent edit race condition | Silent data overwrite | Optimistic locking (`version` column checked in SQL `WHERE` clause -> `409 Conflict`) |
| PII exposure in DB backup / logs | Salary/candidate leak | AES-256-GCM field encryption (`FIELD_ENCRYPTION_KEY`) + AES-256 encrypted `pg_dump` backup script |

## Dependency & CI Hygiene
Run `npm audit --omit=dev` and `npm test` on every pull request; keep `package-lock.json` committed.
