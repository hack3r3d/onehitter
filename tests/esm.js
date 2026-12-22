const assert = require('assert')

// Loads the published entry points with native import(), which resolves to
// dist/esm. `require` does not exist there, so any leftover use of it fails.
const hasSqlite = (() => {
  try { require.resolve('sqlite3'); return true } catch { return false }
})()

describe('ESM build', () => {
  it('resolves to the ESM output', async () => {
    const esm = await import('onehitter')
    assert.notStrictEqual(esm.default, require('../dist/cjs/onehitter.js').default)
    assert.strictEqual(typeof esm.default, 'function')
  })

  it('loads every sub-export', async () => {
    assert.strictEqual(typeof (await import('onehitter/rate-limiter')).InMemoryRateLimiter, 'function')
    assert.strictEqual(typeof (await import('onehitter/db/ensure-ttl')).ensureCreatedAtTTLIndex, 'function')
    assert.strictEqual(typeof (await import('onehitter/db/postgres')).ensurePostgresSchema, 'function')
    assert.strictEqual(typeof (await import('onehitter/db/d1')).ensureD1Schema, 'function')
    assert.strictEqual(typeof (await import('onehitter/db/better-sqlite3')).ensureBetterSqlite3Schema, 'function')
    assert.strictEqual(typeof (await import('onehitter/db/mysql')).ensureMysqlSchema, 'function')
  })

  it('creates an SES transport', async () => {
    const { createSesV2Transport } = await import('onehitter/sender')
    assert.strictEqual(typeof createSesV2Transport('us-east-1').sendMail, 'function')
  })

  ;(hasSqlite ? it : it.skip)('creates and validates an OTP exactly once (SQLite)', async () => {
    const prev = process.env.OTP_DB_DRIVER
    process.env.OTP_DB_DRIVER = 'sqlite'
    try {
      const one = new (await import('onehitter')).default()
      const otp = { contact: 'esm@test.local', otp: one.make(), createdAt: new Date() }
      await one.create(otp)
      const results = await Promise.all([one.validate(otp), one.validate(otp)])
      assert.deepStrictEqual(results.sort(), [false, true])
    } finally {
      if (prev === undefined) delete process.env.OTP_DB_DRIVER
      else process.env.OTP_DB_DRIVER = prev
    }
  })
})
