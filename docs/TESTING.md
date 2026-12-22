# Testing modes

This repo has two categories of tests:

- Unit (default for CI): no external services. Uses stubs/fakes.
- Integration (optional): requires a real MongoDB; the email send test is opt-in and is excluded from the default test run.

## Unit tests (recommended default)

- Run all unit tests:

```
npm run test:unit
```

- Coverage for unit tests only:

```
npm run test:coverage:unit
```

Included unit suites:
- `tests/make.js` — OTP generation behavior
- `tests/rate-limiter-defaults.js` — rate limiter defaults
- `tests/sender.js` — email construction (nodemailer is stubbed)
- `tests/esm.js` — the ESM build under native Node ESM
- `tests/expiry.js` — default OTP lifetime
- `tests/postgres-functions.js` — Postgres path with a fake client
- `tests/mysql-functions.js` — MySQL/MariaDB path with a fake client
- `tests/mailer.js` — custom mailers, including a real SMTP conversation with a local server
- `tests/sqlite-functions.js` — SQLite path with stubbed sqlite3
- `tests/sqlite-open.js` — sqlite3 open and schema errors reject instead of crashing
- `tests/better-sqlite3.js` — better-sqlite3 against real databases
- `tests/sqlite-adapter.js` — adapter forwarding behavior
- `tests/ensure-ttl.js` — Mongo TTL helper logic with fakes (no DB)

## Integration tests (optional)

Requires MongoDB. Either use Testcontainers (no Docker CLI commands) or Docker Compose.

Option A — Testcontainers (recommended):

- Runs a MongoDB container automatically via Mocha bootstrap and always uses it, whatever `.env.test` says.
- If Docker is not at the default socket (e.g. Colima), set `DOCKER_HOST` and `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock`.
- Command:

```
npm run test:integration:tc
```

Option B  Docker Compose:

```
docker-compose up -d mongo
export OTP_MONGO_CONNECTION="mongodb://localhost:27017"
export OTP_MONGO_DATABASE="onehitter-test"
export OTP_MONGO_COLLECTION="otp"
```

Then run:

```
npm run test:integration
```

PostgreSQL, MySQL and MariaDB have their own suites, also run in containers:

```
npm run test:postgres:tc
npm run test:mysql:tc
npm run test:mariadb:tc
```

The Cloudflare D1 suite runs in the local Workers runtime through wrangler. It needs Node 22.19+ but no Cloudflare account:

```
npm run test:d1
```

Integration tests skip when `OTP_MONGO_CONNECTION`, `OTP_POSTGRES_CONNECTION` or `OTP_MYSQL_CONNECTION` is not a local address. To run them against a remote test database anyway, set `ONEHITTER_TEST_ALLOW_REMOTE_DB=true`.

Email/SES tests: real emails are only sent when `ONEHITTER_TEST_SEND_EMAIL=true`, which these scripts set:

```
npm run test:send
npm run test:ses
```

## Notes

- CI runs `test:unit` and enforces coverage thresholds on unit tests only.
- Integration tests are suitable for local or scheduled CI jobs with a Mongo service. If desired, add a separate workflow job that uses `services: mongo` or Testcontainers.
