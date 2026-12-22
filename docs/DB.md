# Database setup and drivers

OneHitter supports six storage drivers:

- MongoDB (default) — production-ready, single-use guarantee with an atomic operation; recommended TTL index for cleanup
- PostgreSQL — single-use guarantee with an atomic operation; you create the table and schedule cleanup
- MySQL and MariaDB — single-use guarantee with an atomic operation; you create the table and schedule cleanup
- Cloudflare D1 — for Workers; single-use guarantee with an atomic operation; you create the table and schedule cleanup
- SQLite with `better-sqlite3` — for apps on a single server; single-use guarantee with an atomic operation; you create the table and schedule cleanup
- SQLite with `sqlite3` (experimental) — convenient for small apps and tests; single-use guarantee; no background TTL cleanup

With every driver, OTPs expire after `OTP_EXPIRY` seconds, or 30 minutes if it is unset or invalid.

Select driver via env, or pass a client (`MongoClient`, `pg`, `mysql2` or `mariadb` pool or connection, `better-sqlite3` Database, or D1 binding), which always takes priority:

```env
# Default is mongodb
OTP_DB_DRIVER=mongodb
# For PostgreSQL
# OTP_DB_DRIVER=postgres
# OTP_POSTGRES_CONNECTION=postgres://user:pass@localhost:5432/myapp
# OTP_POSTGRES_TABLE=onehitter_otp   # optional; "table" or "schema.table"
# For MySQL or MariaDB
# OTP_DB_DRIVER=mysql
# OTP_MYSQL_CONNECTION=mysql://user:pass@localhost:3306/myapp
# OTP_MYSQL_TABLE=onehitter_otp   # optional; "table" or "database.table"
# For SQLite
# OTP_DB_DRIVER=sqlite
# SQLITE_PATH=./onehitter.sqlite   # optional; default is :memory:
```

## MongoDB

Your application owns the MongoClient lifecycle:
- construct a MongoClient (e.g., with ServerApi v1)
- connect at startup and close on shutdown
- pass the client to `create`, `validate`, and `validateStatus`

Minimal Mongo env for the library:
```env
OTP_MONGO_CONNECTION=mongodb://localhost:27017
OTP_MONGO_DATABASE=onehitter
OTP_MONGO_COLLECTION=otp
```

Recommended automatic cleanup (TTL index on `createdAt`):

```js
const { ensureCreatedAtTTLIndex } = require('onehitter/db/ensure-ttl')
await ensureCreatedAtTTLIndex(client, 1800) // seconds; match OTP_EXPIRY
```

It uses `OTP_MONGO_DATABASE` and `OTP_MONGO_COLLECTION`. When working in this repository, `npm run db:ensure-ttl` does the same.

What it does:
- creates a TTL index on `createdAt` if missing
- updates it when the TTL seconds differ from the value you pass

Notes:
- Expiry is also checked in code at validation time; the TTL index is for background deletion
- Changing `OTP_EXPIRY` alone does not modify the TTL index until you run the helper above or recreate the index yourself

Schema (persisted shape):
- `{ contactId: string, otpHash: string, createdAt: Date }`

Notes:
- `contactId` is a deterministic, peppered hash of the original contact (e.g., email).
- The original contact value is **not** stored in the database; it is only provided at call time for hashing and lookups.

## PostgreSQL

Install the driver in your app: `npm install pg`.

Create the table once, at startup or in a migration. This is safe to run repeatedly:

```js
const { Pool } = require('pg')
const { ensurePostgresSchema } = require('onehitter/db/postgres')

const pool = new Pool({ connectionString: process.env.OTP_POSTGRES_CONNECTION })
await ensurePostgresSchema(pool)
```

Or put the equivalent SQL in your own migrations:

```sql
CREATE TABLE onehitter_otp (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  contact_id TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX onehitter_otp_contact_hash_idx ON onehitter_otp (contact_id, otp_hash);
CREATE INDEX onehitter_otp_created_at_idx ON onehitter_otp (created_at);
```

Then either pass your own `pg` Pool or Client, which works whatever `OTP_DB_DRIVER` is set to:

```js
await one.create(pool, { contact, otp, createdAt: new Date() })
const ok = await one.validate(pool, { contact, otp })
```

or set `OTP_DB_DRIVER=postgres` and `OTP_POSTGRES_CONNECTION` and leave the client out. OneHitter then opens its own pool on first use. `OtpAuthService` needs this second form.

Expired OTPs are rejected at validation but not deleted in the background, because PostgreSQL has no TTL indexes. Remove them on a schedule:

```js
const { purgeExpiredPostgresOtps } = require('onehitter/db/postgres')
setInterval(() => purgeExpiredPostgresOtps(pool).catch(console.error), 60 * 60 * 1000)
```

Notes:
- If you validate inside a transaction and roll it back, the OTP becomes valid again

## MySQL and MariaDB

Install `mysql2` (use its promise API) or `mariadb` in your app. Create the table once, at startup or in a migration:

```js
const mysql = require('mysql2/promise')
const { ensureMysqlSchema } = require('onehitter/db/mysql')

const pool = mysql.createPool(process.env.DATABASE_URL)
await ensureMysqlSchema(pool)
```

Or put the equivalent SQL in your own migrations. `created_at` is milliseconds since the epoch, so session time zones do not matter:

```sql
CREATE TABLE onehitter_otp (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  contact_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at BIGINT NOT NULL,
  INDEX contact_hash_idx (contact_id, otp_hash),
  INDEX created_at_idx (created_at)
) ENGINE=InnoDB;
```

Then pass the pool or a connection to `create` and `validate`, or set `OTP_DB_DRIVER=mysql` (`mariadb` also works) and `OTP_MYSQL_CONNECTION` and leave the client out. The second form always uses `mysql2`.

Expired OTPs are rejected at validation but not deleted in the background. Remove them on a schedule:

```js
const { purgeExpiredMysqlOtps } = require('onehitter/db/mysql')
setInterval(() => purgeExpiredMysqlOtps(pool).catch(console.error), 60 * 60 * 1000)
```

Notes:
- If you validate inside a transaction and roll it back, the OTP becomes valid again
- Deadlocks are retried on a pool. On a single connection the error reaches you, because MySQL has rolled back your whole transaction

## Cloudflare D1

Pass the D1 binding as the client. `OTP_DB_DRIVER` is not needed, and nothing extra has to be installed.

`wrangler.jsonc` needs the `nodejs_compat` flag, and a `compatibility_date` of 2025-04-01 or later so that `process.env` is filled from your vars and secrets:

```jsonc
{
  "compatibility_date": "2026-12-01",
  "compatibility_flags": ["nodejs_compat"],
  "d1_databases": [{ "binding": "DB", "database_name": "myapp", "database_id": "..." }]
}
```

Create the table with a D1 migration:

```sql
CREATE TABLE IF NOT EXISTS otp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contactId TEXT NOT NULL,
  otpHash TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_otp_contact_hash ON otp(contactId, otpHash);
CREATE INDEX IF NOT EXISTS idx_otp_createdAt ON otp(createdAt);
```

`ensureD1Schema(env.DB)` from `onehitter/db/d1` does the same from code.

```js
import OneHitter from 'onehitter'
import { purgeExpiredD1Otps } from 'onehitter/db/d1'

const one = new OneHitter()

export default {
  async fetch(request, env) {
    const { contact, otp } = await request.json()
    const status = await one.validateStatus(env.DB, { contact, otp })
    return Response.json({ status }, { status: status === 'ok' ? 200 : 401 })
  },
  // D1 has no TTL indexes: run this from a Cron Trigger
  async scheduled(event, env) {
    await purgeExpiredD1Otps(env.DB)
  },
}
```

Notes:
- Set `OTP_PEPPER` with `wrangler secret put OTP_PEPPER`. `NODE_ENV` may not be `production` in a Worker, in which case a missing pepper is not reported
- `send()` works from a Worker if you set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` as secrets
- The built-in in-memory rate limiter is per isolate, so it does not protect a Worker. Provide your own
- `OtpAuthService` does not work with D1, because it does not pass a client

## SQLite with better-sqlite3

Pass your own `better-sqlite3` Database as the client. `OTP_DB_DRIVER` is not needed, and OTPs can live in the same file as the rest of your data. Needs SQLite 3.35 or later, which every recent `better-sqlite3` bundles.

```js
const Database = require('better-sqlite3')
const { ensureBetterSqlite3Schema, purgeExpiredBetterSqlite3Otps } = require('onehitter/db/better-sqlite3')

const db = new Database('./app.db')
ensureBetterSqlite3Schema(db) // once, at startup

await one.create(db, { contact, otp, createdAt: new Date() })
const ok = await one.validate(db, { contact, otp })

// SQLite has no TTL indexes, so remove expired OTPs on a schedule
setInterval(() => purgeExpiredBetterSqlite3Otps(db), 60 * 60 * 1000)
```

To create the table in your own migrations instead, use the SQL from [Cloudflare D1](#cloudflare-d1); it is the same.

Notes:
- The two helpers are synchronous, like `better-sqlite3`, and throw on error
- If you validate inside a transaction and roll it back, the OTP becomes valid again
- `OtpAuthService` does not work with this driver, because it does not pass a client

## SQLite with sqlite3

- Set `OTP_DB_DRIVER=sqlite` and optionally `SQLITE_PATH` to a file path (default `:memory:`)
- No `MongoClient` is required; call `create(...)` and `validate(...)` without a client
- Expiry is enforced during validation using `OTP_EXPIRY`; there is no background deletion

Caveats:
- Use a centralized database for multi-instance deployments; in-memory or per-instance SQLite files won’t be shared
- For durability, point `SQLITE_PATH` to a persistent volume/file

## Adding new adapters

See `src/db/mongo-adapter.ts`, `src/db/postgres-adapter.ts`, `src/db/mysql-adapter.ts`, `src/db/d1-adapter.ts`, `src/db/better-sqlite3-adapter.ts`, `src/db/sqlite-adapter.ts`, and the shared types in `src/db/shared.ts` for the adapter interface. Contributions for additional drivers are welcome.
