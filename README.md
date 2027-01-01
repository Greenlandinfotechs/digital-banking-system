# BLU Bank: Digital Banking System

Core banking backend for **BLU Bank** (NIBSS bank code **577**), a digital bank built on the **NibssByPhoenix** interbank sandbox.

Customers register, verify their identity with a BVN or NIN, open one account pre-funded with N15,000, send money to customers of BLU Bank and of other banks, check balances and transaction status, and view a private transaction history. Money moves through a **double-entry ledger** that the bank owns, and every balance is reconciled against NIBSS.

**Stack:** Node.js 20+, Express 5, PostgreSQL, Knex, Joi, JWT, Axios

---

## Contents

1. [Requirements](#Requirements)
2. [Architecture](#architecture)
3. [How money moves](#how-money-moves)
4. [API reference](#api-reference)
5. [Getting started](#getting-started)
6. [Testing](#testing)
7. [Security](#security)
8. [NIBSS integration notes](#nibss-integration-notes)
9. [Design decisions](#design-decisions)
10. [Limitations and next steps](#limitations-and-next-steps)
11. [Project structure](#project-structure)

---

## Requirements

| # | Requirement | How it is met |
|---|---|---|
| 1 | Customer onboarding with BVN or NIN before account creation | `POST /kyc/verify` enrols the identity at NIBSS, validates it, and matches the returned name and date of birth against the customer's registration. The ID is stored encrypted. Account opening returns 403 until KYC is `VERIFIED` |
| 2 | Maximum one account per customer, pre-funded with N15,000 | NIBSS issues a NUBAN starting with our bank code (577). `accounts.customer_id` is `UNIQUE` in the database. The N15,000 is posted through the ledger (opening bonus expense to customer) |
| 3 | Name enquiry, intra and inter-bank transfer, balance, transaction status | Own customers are resolved from our database, other banks through NIBSS. Transfers use a three-phase flow with a suspense account, idempotency keys and row locks. Status queries settle pending transfers with NIBSS |
| 4 | Private transaction history and data isolation | Every history and status query starts from the logged-in customer's own account. Another customer's reference returns 404 |

---

## Architecture

The bank's own PostgreSQL database is the **system of record** for customers, accounts, balances and history. NibssByPhoenix is the external network: identity checks, NUBAN issuance and interbank transfers.

```mermaid
flowchart LR
    C[Customer app] -->|JWT| API[BLU Bank API<br/>Express]
    API --> DB[(PostgreSQL<br/>customers, accounts,<br/>ledger, audit)]
    API -->|NIBSS client<br/>token cache, retries| N[NibssByPhoenix]
    N -->|inward transfer webhook| API
    R[Reconciliation script] --> DB
    R --> N
```

Every feature follows the same layers:

```
Route -> Middleware (rate limit, validate, authenticate) -> Controller -> Service -> Database / NIBSS client
```

Controllers handle HTTP only. Business rules live in services, which never see `req` or `res`.

### Data model

| Table | Purpose | Rules enforced by the database |
|---|---|---|
| `customers` | Customer master with a bank-generated CIF number (`CIF000000001`) | Unique email (case-insensitive) and phone. BVN/NIN stored as AES-256-GCM ciphertext, an HMAC lookup hash and the last 4 digits |
| `accounts` | One deposit account per customer | `customer_id` UNIQUE, 10-digit account number, balances can never be negative |
| `gl_accounts` | The bank's internal ledgers | `NIBSS_SETTLEMENT`, `TRANSFER_SUSPENSE`, `OPENING_BONUS_EXPENSE` |
| `transactions` | One row per business event | Unique reference, unique NIBSS reference, unique idempotency key per customer, amount > 0 |
| `ledger_entries` | Double-entry postings | Append-only (a trigger blocks UPDATE and DELETE), each entry posts to exactly one account |
| `audit_logs` | Who did what, when and from where | Logins, KYC, account opening, transfers, webhooks, reconciliation runs |

All money is stored as **integer kobo** (`BIGINT`). N15,000.00 is `1500000`. Naira with decimals only appears at the API edge and in NIBSS calls.

---

## How money moves

Every posting has equal debits and credits. Balance convention for every account: `balance = credits - debits`.

| Event | Debit | Credit |
|---|---|---|
| Account opening (N15,000) | `OPENING_BONUS_EXPENSE` | Customer |
| Transfer, phase 1 (on request) | Sender | `TRANSFER_SUSPENSE` |
| Transfer succeeds, intra-bank | `TRANSFER_SUSPENSE` | Recipient |
| Transfer succeeds, inter-bank | `TRANSFER_SUSPENSE` | `NIBSS_SETTLEMENT` |
| Transfer definitely fails (refund) | `TRANSFER_SUSPENSE` | Sender |
| Inward transfer from another bank | `NIBSS_SETTLEMENT` | Customer |

### The three-phase transfer

A transfer touches two systems (our database and NIBSS) that cannot share one database transaction, so it runs in three phases:

```mermaid
sequenceDiagram
    participant C as Customer
    participant B as BLU Bank
    participant N as NIBSS
    C->>B: POST /transfers (Idempotency-Key)
    B->>B: Phase 1: lock accounts, debit sender, credit suspense (PENDING)
    B->>N: Phase 2: POST /api/transfer
    alt NIBSS SUCCESS
        B->>B: Phase 3: suspense to recipient or settlement (SUCCESS)
        B-->>C: 201 Created
    else NIBSS 4xx (it refused)
        B->>B: Phase 3: suspense back to sender (FAILED)
        B-->>C: 422 Unprocessable
    else Timeout, 5xx or no reply
        B->>B: Stay PENDING, money held in suspense
        B-->>C: 202 Accepted
    end
```

**A timeout is not a failure.** NIBSS may have moved the money even if its reply was lost, so refunding would let the bank lose it. A pending transfer is settled later by the status query (`GET /transactions/:reference`) or by reconciliation.

---

## API reference

Base URL: `/api/v1`. Protected routes need `Authorization: Bearer <token>` from login.

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/health` | | Service and database status |
| POST | `/auth/register` | | Create a customer (returns a token) |
| POST | `/auth/login` | | Log in (returns a token) |
| GET | `/auth/me` | Bearer | Profile and next onboarding step |
| POST | `/kyc/verify` | Bearer | Verify identity: `{ "kycType": "BVN" \| "NIN", "kycId": "11 digits" }` |
| POST | `/accounts` | Bearer | Open the customer's single account |
| GET | `/accounts/me` | Bearer | Account details |
| GET | `/accounts/me/balance` | Bearer | Ledger, available and pending outgoing balance |
| GET | `/transfers/name-enquiry/:accountNumber` | Bearer | Resolve an account to its holder's name |
| POST | `/transfers` | Bearer | Send money: `{ "destinationAccount", "amount", "narration" }`. Optional `Idempotency-Key` header |
| GET | `/transactions` | Bearer | Own statement. Query: `page`, `limit` (max 100), `direction` (`debit`/`credit`), `from`, `to` (`YYYY-MM-DD`) |
| GET | `/transactions/:reference` | Bearer | Status of one of your own transactions. Settles it with NIBSS if pending |
| POST | `/webhooks/nibss/:secret` | Secret URL | Inward-transfer notifications from NIBSS |

### Response format

```json
{ "success": true, "data": { } }
{ "success": false, "error": { "code": "CONFLICT", "message": "You already have an account" } }
```

### Transfer status codes

| HTTP | Meaning |
|---|---|
| 201 | Transfer completed |
| 202 | Accepted, still waiting for NIBSS confirmation |
| 422 | NIBSS refused it. The sender was refunded |
| 200 | Duplicate `Idempotency-Key`: the original result is returned and no money moves |

---

## Getting started

### Prerequisites

- Node.js 20 or later
- PostgreSQL 14 or later
- NibssByPhoenix credentials (see step 3)

### 1. Install

```bash
git clone https://github.com/Greenlandinfotechs/digital-banking-system.git
cd digital-banking-system
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

### 2. Database

Create an empty database called `digital_bank`, set `DATABASE_URL` in `.env`, then:

```bash
npm run migrate
```

### 3. NibssByPhoenix credentials

Onboard once to receive an API key, secret, bank code and bank name:

```
POST https://nibssbyphoenix.onrender.com/api/fintech/onboard
{ "name": "Your name", "email": "you@example.com" }
```

Put the values in `.env`, then check the connection:

```bash
npm run nibss:check
```

### 4. Secrets

Generate and add to `.env`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # KYC_ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # WEBHOOK_SECRET
```

The app refuses to start if any required setting is missing or too weak.

### 5. Run

```bash
npm run dev
```

Check `GET http://localhost:4000/api/v1/health`.

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start with auto-reload |
| `npm start` | Start in production mode |
| `npm run migrate` | Apply database migrations |
| `npm run migrate:rollback` | Roll back all migrations |
| `npm run nibss:check` | Verify NIBSS credentials and bank identity |
| `npm run nibss:probe` | Record the live NIBSS response shapes (opens 2 test accounts; run once) |
| `npm run reconcile` | Compare the ledger with NIBSS and settle pending transfers |
| `npm run reconcile -- --resolve` | Also settle stuck transfers when the balance evidence is unambiguous |
| `npm run nibss:simulate-inward -- <account> <amount>` | Make a real inward transfer at NIBSS for testing the webhook |
| `npm run nibss:register-webhook -- <public URL>` | Register the webhook URL with NIBSS |

---

## Testing

The Postman collection in [`docs/postman`](docs/postman) covers every endpoint. Import the collection and the environment template, set `baseUrl`, and run the requests in order:

1. Register, then log in (the login script stores the token)
2. KYC verify with a made-up 11-digit BVN or NIN (real numbers are not allowed)
3. Open account
4. Name enquiry, then transfer
5. Balance, history and transaction status
6. Log in as a second customer and confirm the first customer's references return 404

Generate a unique test BVN or NIN:

```bash
node -e "console.log(String(Math.floor(1e10 + Math.random() * 9e10)))"
```

### Scenarios verified

| Area | Scenario | Result |
|---|---|---|
| KYC | Duplicate BVN, name or date-of-birth mismatch, repeated attempts | 409, 400, 429 after 5 failures per hour |
| Accounts | Second account, account without KYC, two simultaneous requests | 409, 403, exactly one account |
| Transfers | Overspend, transfer to self, invalid input | 400 |
| Transfers | Same `Idempotency-Key` sent twice | One transfer, original result returned |
| Transfers | 6 simultaneous N4,000 transfers from N15,000 | 3 succeed, 3 refused |
| Transfers | NIBSS refuses / times out | Refunded / held as PENDING |
| Privacy | Customer requests another customer's reference | 404 |
| Webhook | Forged amount, unknown reference, wrong secret, repeat | Rejected, rejected, 401, no double credit |
| Reconciliation | Missed webhook, stuck transfer | Detected; settled only on hard evidence |

---

## Security

| Measure | Where |
|---|---|
| Passwords hashed with bcrypt (cost 12) | `auth.service.js` |
| Same error for unknown email and wrong password, with a dummy hash to equalise timing | `auth.service.js` |
| JWT (HS256, 1 hour, algorithm pinned); identity always taken from the token, never the body | `middleware/auth.js` |
| Rate limits: login/register, KYC attempts per customer, transfers per customer | `middleware/rateLimiter.js` |
| Unknown request fields stripped (blocks mass assignment such as `kyc_status: VERIFIED`) | `middleware/validate.js` |
| BVN/NIN encrypted with AES-256-GCM; duplicate check via HMAC-SHA256; separate HKDF sub-keys | `utils/crypto.js` |
| Response allow-list: password hash and raw BVN/NIN never leave the server | `toPublicCustomer` |
| Webhook: secret URL, constant-time comparison, every notification verified with NIBSS before crediting | `webhook.*` |
| Ledger is append-only, enforced by a database trigger | migration `create_ledger_entries` |
| Security headers (helmet), no stack traces in production, NIBSS request bodies never logged | `app.js`, `errorHandler.js`, `nibss.client.js` |
| Audit trail of security and money events | `audit_logs` |

---

## NIBSS integration notes

The live NibssByPhoenix API differs from its PDF documentation. These differences were found with `scripts/nibss-probe.js` and are handled in `nibss.client.js`:

| Area | Documentation | Live API |
|---|---|---|
| Response envelopes | Flat objects | `validateBvn` wraps in `data`, `validateNin` in `response`, `account/create` in `account` |
| `account/create` kycType | `"BVN"` | Only lowercase `"bvn"` / `"nin"` work; uppercase returns a misleading 500 |
| Transfer response | `transactionId`, `from`, `to` | `reference`, `senderAccount`, `receiverAccount` |
| Name enquiry | Returns `bankName` | Returns `bankCode` only |
| Amounts | Not specified | Kobo accepted (`"1.50"`); balances returned as decimals |
| Duplicate BVN | Lowercase message | 400 `"BVN already linked to an account"` |
| Account list | Not specified | Includes each account's `kycID`, used to recover an account if a creation reply is lost |

The client also caches the NIBSS token (refreshed a minute before expiry, one shared refresh for parallel requests), retries once on 401, waits up to 70 seconds for the free Render server to wake up, and separates definite failures (4xx) from unknown outcomes (timeouts).

---

## Design decisions

| Decision | Reason |
|---|---|
| Own ledger as system of record, NIBSS as the network | How real banks work: balances and history belong to the bank |
| NIBSS-issued NUBAN as the account number | The sandbox has no endpoint to register bank-generated numbers; the number already carries our bank code. The bank generates its own CIF numbers and transaction references |
| Intra-bank transfers mirrored to NIBSS | NIBSS keeps its own balance per account; without mirroring the two ledgers drift and later inter-bank transfers fail |
| Double-entry with suspense | Money in flight is always accounted for; suspense must equal pending transfers |
| PostgreSQL with Knex | ACID transactions, row locks and CHECK constraints for money rules, with readable SQL and versioned migrations |
| Rules enforced in code and in the database | Code gives friendly errors; constraints stop races and bugs |
| 404 instead of 403 for other customers' data | Does not reveal that a reference exists |

---

## Limitations and next steps

- Reconciliation runs on demand; in production it would be a scheduled job with alerts
- No admin interface for reviewing flagged reconciliation items
- Access tokens only (no refresh tokens or logout list)
- The free NIBSS sandbox can take 20 to 50 seconds to wake up, so the first request of the day may return 202 Pending
- Automated tests (Jest + Supertest) would replace the manual Postman scenarios

---

## Project structure

```
src/
  app.js, server.js        Express app, startup checks, graceful shutdown
  config/                  Environment configuration with fail-fast validation
  db/                      Knex connection and migrations
  middleware/              auth, validation, rate limits, errors
  routes/                  HTTP routes per feature
  controllers/             Request/response handling
  services/                Business logic: auth, KYC, accounts, ledger, transfers,
                           transactions, webhook, reconciliation, NIBSS client
  validators/              Joi schemas
  utils/                   AppError, crypto, money, references
scripts/                   NIBSS check, probe, reconciliation, webhook tools
docs/postman/              Postman collection and environment template
```

---

## Author

**Emmanuel Ayodele**
