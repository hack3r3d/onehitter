// Mocha gating helpers to skip integration tests when env is unsafe/missing.
// Logs an explicit reason before skipping so CI logs are informative.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLocalMongoUri(uri) {
  const m = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri)
  if (!m) return false // includes mongodb+srv, which is always remote
  return m[1].split(',').every((h) => LOCAL_HOSTS.has(h.replace(/:\d+$/, '').toLowerCase()))
}

function skipUnlessLocal(ctx, envName, script) {
  const uri = process.env[envName]
  if (!uri) {
    console.warn(`[SKIP] ${envName} not set. Run "${script}" to use Testcontainers.`)
    ctx.skip()
  }
  if (!LOCAL_HOSTS.has(new URL(uri).hostname) && process.env.ONEHITTER_TEST_ALLOW_REMOTE_DB !== 'true') {
    console.warn(`[SKIP] ${envName} is not local. Run "${script}", or set ONEHITTER_TEST_ALLOW_REMOTE_DB=true to use it anyway.`)
    ctx.skip()
  }
}

module.exports = {
  isLocalMongoUri,
  // Real emails are only sent when explicitly requested (npm run test:send / test:ses)
  skipIfEmailNotEnabled(ctx) {
    if (process.env.ONEHITTER_TEST_SEND_EMAIL !== 'true') {
      console.warn('[SKIP] Real email tests: run "npm run test:send" or "npm run test:ses" to send through AWS SES.')
      ctx.skip()
    }
  },
  skipIfNoMongoConnection(ctx) {
    if (!(process.env.OTP_MONGO_CONNECTION || process.env.MONGO_CONNECTION)) {
      console.warn('[SKIP] Integration tests: OTP_MONGO_CONNECTION not set. Set OTP_MONGO_CONNECTION or run "npm run test:integration:tc" to use Testcontainers.')
      ctx.skip()
    }
    const uri = process.env.OTP_MONGO_CONNECTION || process.env.MONGO_CONNECTION
    if (!isLocalMongoUri(uri) && process.env.ONEHITTER_TEST_ALLOW_REMOTE_DB !== 'true') {
      console.warn('[SKIP] Integration tests: OTP_MONGO_CONNECTION is not local. Run "npm run test:integration:tc", or set ONEHITTER_TEST_ALLOW_REMOTE_DB=true to use it anyway.')
      ctx.skip()
    }
  },
  skipIfNoPostgresConnection(ctx) {
    skipUnlessLocal(ctx, 'OTP_POSTGRES_CONNECTION', 'npm run test:postgres:tc')
  },
  skipIfNoMysqlConnection(ctx) {
    skipUnlessLocal(ctx, 'OTP_MYSQL_CONNECTION', 'npm run test:mysql:tc')
  },
  skipIfNotTestDatabase(ctx) {
    const db = process.env.OTP_MONGO_DATABASE || process.env.MONGO_DATABASE
    if (!db || db.search(/test/) < 0) {
      console.warn(`[SKIP] Integration tests: OTP_MONGO_DATABASE must include "test" to protect data. Current value: ${db || '<unset>'}`)
      ctx.skip()
    }
  },
}
