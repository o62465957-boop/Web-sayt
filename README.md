# PEAK FACTORY OS

Production-ready, real-time, multi-user **ERP & MES** platform for **PEAK Beverage Factory (Uzbekistan)**.

- **Interface Languages**: Uzbek Latin (default), English, Russian (`uz` / `en` / `ru`)
- **Currency & Timezone**: UZS (`soʻm`), `Asia/Tashkent`
- **Brand Palette**: Navy `#0B3C5D` · Ice Blue `#4FC3F7` · Light & Dark Themes · Self-hosted `Manrope`

---

## Quick Setup (< 10 Minutes)

### Option A: Docker Compose (App + PostgreSQL + Redis + Nginx HTTPS)

1. **Copy environment template & generate secrets**:
   ```bash
   cp .env.example .env
   # Set strong SQL_PASSWORD, SESSION_SECRET (32+ chars), FIELD_ENCRYPTION_KEY (32-byte hex or passphrase)
   ```
2. **Provision local self-signed TLS certs for Nginx** (or mount Let's Encrypt certs in `./nginx/certs/`):
   ```bash
   mkdir -p nginx/certs
   openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
     -keyout nginx/certs/privkey.pem -out nginx/certs/fullchain.pem \
     -subj "/CN=localhost"
   ```
3. **Launch stack**:
   ```bash
   docker compose up -d --build
   docker compose exec app npm run db:push
   ```
4. **Open `https://localhost`** — complete the **First-Run CEO Setup Wizard** (zero hardcoded demo accounts).

### Option B: Local / Cloud SQL Development

1. Configure `.env` with `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME` (and optional `REDIS_URL`).
2. Install & push Drizzle schema:
   ```bash
   npm install
   npm run db:push
   npm run dev
   ```
3. Open `http://localhost:3000`.

---

## Passkeys & Biometrics Privacy

PEAK FACTORY OS uses **WebAuthn / FIDO2** (`userVerification: "required"`) as its primary sign-in for Face ID, Touch ID, Windows Hello, and Android biometrics. **Biometric templates and face images never leave the employee's device**—the server only verifies cryptographic signatures against stored public keys. Employees can register, rename, and revoke multiple devices in **Profile > Security**.

---

## Role & Permission Matrix

| Module / Capability | CEO (`ceo`) | Accountant (`acc`) | Operations (`ops`) | HR (`hr`) | Quality (`qc`) | Statistician (`stat`) | Employee (`emp`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Home Overview** | Full | View | View | View | View | View | — |
| **Finance Scenarios** | Edit | View | — | — | — | Edit | — |
| **Growth / KPI** | Edit | — | Edit | — | — | Edit | — |
| **Factory & Kiosk** | Edit | — | Edit | — | View | — | View / Progress |
| **Quality Lab & Release** | Inspect + Release (Step-Up) | — | View | — | Inspect + Release (Step-Up) | — | — |
| **Books / Ledger / Payroll** | Post + Payroll (Step-Up) | Post + Payroll (Step-Up) | — | — | — | — | — |
| **HR & Encrypted Salaries** | Edit + View Salaries | — | — | Edit + View Salaries | — | — | — |
| **Letters & `.docx` I/O** | All + Word I/O | Dept Send | Dept Send | Dept Send | — | Dept Send | — |
| **Tasks** | Create + Approve + Work | Dept Work | Create + Approve + Work | Create + Approve + Work | Dept Work | — | Assigned Work |
| **Ideas & Risks** | Create + Decide | — | Create + Vote | — | — | — | Create + Vote |
| **Export Center & Bulk Import** | Export + Import (Step-Up) | — | — | — | — | Export + Import (Step-Up) | — |
| **Admin, Roles & Audit Log** | Full (Step-Up) | — | — | — | — | — | — |

Custom roles can be created and updated dynamically by the CEO in **Admin & Audit**.

---

## API Overview

| Prefix | Purpose |
| :--- | :--- |
| `GET /api/health` | Liveness & timezone health check |
| `/api/auth/*` | Bootstrap CEO wizard, Argon2id login + TOTP, WebAuthn passkeys, Google Firebase login, refresh rotation, 5-min step-up, 24h invites |
| `/api/users`, `/api/roles` | User onboarding/status & custom RBAC matrix management |
| `/api/finance`, `/api/kpi*` | Financial scenario modeling (optimistic locking), monthly KPIs, `.xlsx`/`.csv` dry-run bulk import |
| `/api/factory/*` | Orders, BOM inventory restock, open/cancel batches, Shop-Floor Kiosk progress |
| `/api/quality/*` | Lab measurements (auto pass/fail Brix/pH/CO2/fill), quarantine alerts, step-up batch release |
| `/api/books/*` | Trial balance, immutable double-entry ledger, reversing entries, payroll posting, primary docs |
| `/api/hr/*` | Headcount, encrypted salaries, encrypted candidate pipeline |
| `/api/letters/*` | Auto-numbered correspondence (`OUT-YYYY-XXXX`), read receipts, replies, `.docx` import & letterhead QR `.docx` export |
| `/api/tasks/*`, `/api/ideas/*` | Kanban/table tasks with comments & history; ideas/risks voting & CEO decisions |
| `/api/export/*`, `/api/files/*` | Branded ExcelJS `.xlsx` (formulas + formatting), UTF-8 BOM `.csv`, signed file uploads/downloads |
| `/api/audit/*` | SHA-256 hash-chained audit log viewer, integrity verification, CSV export, data retention config |
| Socket.IO `/socket.io` | Authenticated real-time broadcasts (`domain:event`) + reconnect event replay (`events:replay`) |

---

## Automated Backups & Restore

Create an encrypted daily backup using AES-256-CBC (`PBKDF2`):
```bash
export BACKUP_PASSPHRASE="your-strong-backup-passphrase"
sh scripts/backup.sh
```
Restore from an encrypted backup:
```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass env:BACKUP_PASSPHRASE \
  -in backups/peak_peak_factory_YYYYMMDD_HHMMSS.sql.gz.enc \
  | gunzip | docker compose exec -T postgres psql -U peak -d peak_factory
```

## Testing & Verification
```bash
npm test
npm run lint
npm run build
```
