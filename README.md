# OneHitter

**One-time passwords that run in your app, on your database, through your mail provider.**

OneHitter is a Node.js library for signing people in or confirming an address with an emailed code. It creates the code, stores a hash of it, sends the email, and accepts the code exactly once. It is a library rather than a service: there is no account to create, no API to call and nothing in between your app and your users.

## Why own this

Sign-in is a bad place to depend on someone else's roadmap, pricing or uptime.

- **Your data stays in your database.** Codes and contacts are stored only as hashes, in a table or collection you control. OneHitter sends nothing to its authors or to anyone else. The only outside party involved is the mail provider you choose, which has to see the address and the code to deliver them.
- **It works the way you decide.** You set the code length, expiry, email content and rate limits, and you choose when to upgrade.
- **It fits what you already run.** Pass in the database client and mailer your app already uses. Changing either one later does not change your sign-in code.
- **You can read all of it.** It is a small MIT-licensed codebase.

## Works with

| Databases | How to connect |
|---|---|
| MongoDB (default) | Pass a `MongoClient` |
| PostgreSQL | Pass a `pg` Pool or Client, or set `OTP_DB_DRIVER=postgres` |
| MySQL and MariaDB | Pass a `mysql2/promise` or `mariadb` pool or connection, or set `OTP_DB_DRIVER=mysql` |
| Cloudflare D1 | Pass the binding, e.g. `env.DB` |
| SQLite with `better-sqlite3` | Pass the `Database` |
| SQLite with `sqlite3` (small apps and tests) | Set `OTP_DB_DRIVER=sqlite` |

| Mailers | How to connect |
|---|---|
| AWS SES (default) | AWS credentials in the environment |
| Resend, Postmark, SendGrid or any other API | Pass a function as `mailer` |
| SMTP, or any Nodemailer transport | Pass the transport as `mailer` |

Any database works with any mailer. It runs on Node 20.19+, 22.12+ and 24, and on Cloudflare Workers with `nodejs_compat`. ESM, CommonJS and TypeScript are all supported.

## Quick start

1) Install OneHitter and the driver for your database (`pg`, `mysql2`, `better-sqlite3` or `sqlite3`; MongoDB is included)
```bash
npm install onehitter pg
```

2) Configure
```env
OTP_PEPPER=a-long-random-secret     # required in production
OTP_MESSAGE_FROM=noreply@example.com
OTP_MESSAGE_SUBJECT=Your verification code
OTP_URL=https://example.com/verify
OTP_EXPIRY=1800                     # seconds; 30 minutes if unset
```

3) Send a code and check it. This example uses PostgreSQL and Resend:
```js
const { Pool } = require('pg')
const { Resend } = require('resend')
const OneHitter = require('onehitter').default
const { ensurePostgresSchema } = require('onehitter/db/postgres')

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const resend = new Resend(process.env.RESEND_API_KEY)

const one = new OneHitter({
  mailer: async (message) => {
    const { error } = await resend.emails.send(message)
    if (error) throw new Error(error.message)
  },
})

await ensurePostgresSchema(pool) // creates the table if needed

// When someone asks to sign in
const otp = one.make()
await one.create(pool, { contact: 'user@example.com', otp, createdAt: new Date() })
await one.send('user@example.com', otp)

// When they enter the code
const ok = await one.validate(pool, { contact: 'user@example.com', otp })
```

To use another database or mailer, change the client or the `mailer`. The calls stay the same.

## Choose your database

### MongoDB
Set `OTP_MONGO_DATABASE` and `OTP_MONGO_COLLECTION`, then pass your client:
```js
const { MongoClient } = require('mongodb')

const client = await new MongoClient(process.env.OTP_MONGO_CONNECTION).connect()
await one.create(client, { contact, otp, createdAt: new Date() })
const ok = await one.validate(client, { contact, otp })
```

### MySQL or MariaDB
```js
const mysql = require('mysql2/promise')
const { ensureMysqlSchema } = require('onehitter/db/mysql')

const pool = mysql.createPool(process.env.DATABASE_URL)
await ensureMysqlSchema(pool) // creates the table if needed
await one.create(pool, { contact, otp, createdAt: new Date() })
const ok = await one.validate(pool, { contact, otp })
```

### SQLite with better-sqlite3
```js
const Database = require('better-sqlite3')
const { ensureBetterSqlite3Schema } = require('onehitter/db/better-sqlite3')

const db = new Database('./app.db')
ensureBetterSqlite3Schema(db) // creates the table if needed
await one.create(db, { contact, otp, createdAt: new Date() })
const ok = await one.validate(db, { contact, otp })
```

### Cloudflare D1
Needs the `nodejs_compat` flag. Create the table first, see [DB.md](docs/DB.md#cloudflare-d1).
```js
import OneHitter from 'onehitter'

const one = new OneHitter()

export default {
  async fetch(request, env) {
    const { contact, otp } = await request.json()
    const ok = await one.validate(env.DB, { contact, otp })
    return Response.json({ ok }, { status: ok ? 200 : 401 })
  },
}
```

PostgreSQL is shown in the quick start. Table definitions, connecting from env and the `sqlite3` driver are covered in [DB.md](docs/DB.md).

## Choose your mailer

AWS SES is used when you do not pass a `mailer`. Otherwise pass a function that receives `{ from, to, subject, text, html }` and throws if sending fails:

```js
const one = new OneHitter({
  mailer: (message) => sgMail.send(message), // SendGrid
})
```

or a Nodemailer transport, which covers any SMTP server, including your own:

```js
const nodemailer = require('nodemailer')

const one = new OneHitter({
  mailer: nodemailer.createTransport(process.env.SMTP_URL),
})
```

Resend, Postmark, SendGrid, SMTP and SES setup, and how to customize the message, are in [EMAIL.md](docs/EMAIL.md).

## What it guarantees
- **Single use:** a code is checked and deleted in one step, so only one of several simultaneous attempts can succeed. The `sqlite3` driver relies on a slightly weaker pattern, see [Limitations](#limitations).
- **Expiry:** codes are rejected after `OTP_EXPIRY` seconds, or 30 minutes if it is unset.
- **No plaintext:** codes and contacts are stored as HMAC-SHA256 hashes keyed with your `OTP_PEPPER`. With `NODE_ENV=production`, OneHitter refuses to run without one.
- **Clear outcomes:** `validateStatus()` returns `'ok'`, `'not_found'`, `'expired'` or `'blocked'`.

Rate limiting is **off by default**. Turn it on before going live: [RATE_LIMITING.md](docs/RATE_LIMITING.md).

## API at a glance
- `make(): string` — generate an OTP according to env flags (`OTP_LENGTH`, `OTP_*`); values greater than 64 are capped at 64 characters
- `create(client, { contact, otp, createdAt }): Promise<InsertOneResult>` — MongoDB, PostgreSQL, MySQL/MariaDB, better-sqlite3 or Cloudflare D1
- `create({ contact, otp, createdAt }): Promise<InsertOneResult>` — PostgreSQL, MySQL/MariaDB or SQLite (no client)
- `send(to, otp): Promise<void>` — emails the code through your `mailer`, or AWS SES
- `validate(...): Promise<boolean>` — true only when consumed successfully
- `validateStatus(...): Promise<'ok' | 'not_found' | 'expired' | 'blocked'>`

Example: validateStatus
```js
const status = await one.validateStatus(client, { contact: 'user@example.com', otp })
if (status === 'ok') {
  // proceed
} else if (status === 'expired') {
  // ask user to request a new OTP
} else if (status === 'blocked') {
  // tell user to slow down
} else {
  // not_found — wrong/already used/TTL-removed
}
```

## Databases
- Default: MongoDB. Your app owns the `MongoClient` (construct, connect/close, pass to `create`/`validate`).
- PostgreSQL: pass a `pg` Pool or Client, or set `OTP_DB_DRIVER=postgres` and `OTP_POSTGRES_CONNECTION`. Create the table first with `ensurePostgresSchema()` (see docs/DB.md).
- MySQL/MariaDB: pass a `mysql2/promise` or `mariadb` pool or connection, or set `OTP_DB_DRIVER=mysql` and `OTP_MYSQL_CONNECTION`. Create the table first with `ensureMysqlSchema()` (see docs/DB.md).
- Cloudflare D1: pass the binding (`env.DB`) from a Worker with `nodejs_compat` enabled. Create the table first (see docs/DB.md).
- SQLite with `better-sqlite3`: pass the `Database`. Create the table first (see docs/DB.md).
- Optional: SQLite with `sqlite3` (`OTP_DB_DRIVER=sqlite`, optional `SQLITE_PATH`); good for tests/small apps.

### Cleaning up expired codes
Expired codes are always rejected, but their rows stay in the database until they are removed:

- MongoDB: create a TTL index once with `ensureCreatedAtTTLIndex(client, ttlSeconds)` from `onehitter/db/ensure-ttl`.
- PostgreSQL: call `purgeExpiredPostgresOtps(pool)` from `onehitter/db/postgres` on a schedule.
- MySQL/MariaDB: call `purgeExpiredMysqlOtps(pool)` from `onehitter/db/mysql` on a schedule.
- Cloudflare D1: call `purgeExpiredD1Otps(env.DB)` from `onehitter/db/d1` in a Cron Trigger.
- better-sqlite3: call `purgeExpiredBetterSqlite3Otps(db)` from `onehitter/db/better-sqlite3` on a schedule.
- sqlite3: no helper; delete old rows from the `otp` table yourself.

### Database driver env
- `OTP_DB_DRIVER` (optional): selects the storage driver.
  - `mongodb` (default): uses the MongoDB adapter and only requires the `mongodb` dependency.
  - `postgres`: uses the PostgreSQL adapter and requires the host app to install `pg` (`npm install pg`). It is not loaded otherwise.
  - `mysql`: uses the MySQL/MariaDB adapter and requires the host app to install `mysql2`. It is not loaded otherwise.
  - `sqlite`: uses the built-in SQLite adapter and requires the host app to install `sqlite3` (for example, `npm install sqlite3`). When `OTP_DB_DRIVER=mongodb`, `sqlite3` is not required and is not loaded.

Details and tradeoffs: docs/DB.md

## More docs and examples
- Architecture and design: [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Database setup and TTL index: [DB.md](docs/DB.md)
- Mailers and templates (Resend, Postmark, SendGrid, SMTP, SES): [EMAIL.md](docs/EMAIL.md)
- Rate limiting: [RATE_LIMITING.md](docs/RATE_LIMITING.md)
- Security and hashing: [SECURITY.md](docs/SECURITY.md)
- Testing strategy and commands: [TESTING.md](docs/TESTING.md)
- Usage examples: [examples](examples)

## Limitations

- Storage drivers
  - MongoDB: fully supported and recommended for production.
  - PostgreSQL: supported for production. There is no background cleanup; schedule `purgeExpiredPostgresOtps()`.
  - MySQL/MariaDB: supported for production. There is no background cleanup; schedule `purgeExpiredMysqlOtps()`.
  - Cloudflare D1: supported in Workers. There is no background cleanup; schedule `purgeExpiredD1Otps()`.
  - better-sqlite3: supported for apps on a single server. There is no background cleanup; schedule `purgeExpiredBetterSqlite3Otps()`.
  - sqlite3: provided for small apps/tests. Not suitable for multi-instance deployments; there’s no shared state across processes and no background TTL cleanup.

- Email transport
  - Delivery, bounces and sender verification are handled by your mail provider. `send()` finishes when the provider accepts the message, not when it arrives.
  - `send()` does not retry. If your `mailer` throws, the error reaches you.
  - The AWS SDK is installed even if you use another mailer.

- Expiry and cleanup
  - Expiry is enforced at validation time. Automatic deletion of expired OTPs in MongoDB requires a TTL index on `createdAt`. Changing `OTP_EXPIRY` does not change the TTL index; run `ensureCreatedAtTTLIndex()` again to update it.
  - SQLite has no background cleanup; old rows persist until validated or removed by your app.

- Rate limiting
  - Default limiter is a no-op. You must wire a real, centralized limiter (e.g., Redis) for production. The built-in in-memory limiter is single-process only (not distributed).

- Security model
  - Requires a server-side pepper (`OTP_PEPPER`) in production to protect OTP hashes. Email is not a confidential channel; OTP length/charset should be tuned for your risk profile.
  - Not a full auth provider: no device binding, phishing resistance, or step-up auth; just email OTP.

- Concurrency and multiple OTPs
  - Single-use is guaranteed atomically for MongoDB, PostgreSQL, MySQL/MariaDB, better-sqlite3 and D1; the `sqlite3` driver uses a “newest id wins” and delete-on-validate pattern. In multi-instance environments, prefer one of those.
  - The library allows multiple active OTPs per contact (e.g., resends). Only the matched one is consumed; older codes may remain until TTL/validation unless your app pre-cleans.

- Time assumptions
  - Expiry uses server time; keep clocks in sync across instances.

- Scope
  - OneHitter is built for email. SMS and push are not supported.
  - Internationalization, deliverability management, and compliance (PCI/HIPAA, etc.) are out of scope and depend on your environment.

## 🤝 Contributing

This project is an open-source effort, and all contributions are welcome, big or small. Whether you're fixing a typo, squashing a nasty bug, writing documentation, or proposing a major new feature, your help can have a real impact on this project.

Here are a few ways you can support the OneHitter:

🐛 Reporting Bugs

If you find a bug, please check the existing issues list to see if it has already been reported. If not, open a new issue and include:

Steps to reproduce the bug.

The expected behavior versus the actual behavior.

The environment (OS, Node version, browser, etc.) where the bug occurred.

✨ Feature Requests

Have an idea for how OneHitter could be improved? Open an issue and use the "Feature Request" label. Describe the proposed feature, why it would be useful, and how you imagine it working.

💻 Code Contributions (Pull Requests)

We encourage you to submit Pull Requests (PRs). If you're ready to dive into the code, here's our simple workflow:

1. Fork the repository and clone it locally.

2. Create a new branch for your fix or feature:

3. git checkout -b feature/your-feature-name
OR git checkout -b bugfix/issue-number

4. Make your changes. Please ensure your code follows the existing style, includes appropriate comments, and passes all existing tests.

5. Write tests for any new features or bug fixes.

6. Commit your changes with a descriptive commit message.

7. Push your branch and open a Pull Request against the main branch of this repository.

It's a simple seven step process.

I'm especially looking for ...

* TypeScript Refactoring: Improving type safety and clarity across the codebase.

* Performance Optimizations: Identifying and improving bottlenecks.

* Security Improvements: Making sure the otp are as secure in the db and code as possible.

* Databases: OneHitter supports MongoDB, PostgreSQL, MySQL/MariaDB, SQLite and Cloudflare D1. An adapter for any other database is welcome.

* Documentation: Adding more examples, tutorials, or clarifying existing docs.

Thank you for helping build great software. I look forward to reviewing your contributions.

If you don't want to write code, you can still help by sending me money via [Venmo](https://venmo.com/unifly)
