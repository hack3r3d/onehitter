const assert = require('assert')
const { skipIfNoPostgresConnection } = require('./helpers/gating')

const OneHitter = require('../dist/cjs/onehitter.js').default
const { ensurePostgresSchema, purgeExpiredPostgresOtps } = require('../dist/cjs/db/postgres.js')

const contact = 'pg-user@test.local'
const ENV = { OTP_POSTGRES_TABLE: 'onehitter_test_otp', OTP_EXPIRY: '60', OTP_DB_DRIVER: 'postgres' }

describe('OneHitter (Postgres driver)', () => {
  const one = new OneHitter()
  let pool
  let saved

  before(async function () {
    skipIfNoPostgresConnection(this)
    saved = Object.keys(ENV).map((k) => [k, process.env[k]])
    Object.assign(process.env, ENV)
    const { Pool } = require('pg')
    pool = new Pool({ connectionString: process.env.OTP_POSTGRES_CONNECTION, max: 10 })
    // Several instances starting at once must not collide
    await Promise.all(Array.from({ length: 8 }, () => ensurePostgresSchema(pool)))
  })

  beforeEach(() => pool.query('TRUNCATE onehitter_test_otp'))

  after(async () => {
    if (!pool) return
    await pool.query('DROP TABLE IF EXISTS onehitter_test_otp')
    await pool.end()
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })

  const make = (createdAt = new Date()) => ({ contact, otp: one.make(), createdAt })

  it('validates once with a passed pool', async () => {
    const otp = make()
    const res = await one.create(pool, otp)
    assert.ok(res.insertedId)
    assert.strictEqual(await one.validateStatus(pool, { contact, otp: 'wrong' }), 'not_found')
    assert.strictEqual(await one.validateStatus(pool, { contact: 'other@test.local', otp: otp.otp }), 'not_found')
    assert.strictEqual(await one.validateStatus(pool, otp), 'ok')
    assert.strictEqual(await one.validateStatus(pool, otp), 'not_found')
  })

  it('works without a client using OTP_POSTGRES_CONNECTION', async () => {
    const otp = make()
    await one.create(otp)
    assert.strictEqual(await one.validate(otp), true)
  })

  it('works from the ESM build', async () => {
    const esm = new (await import('onehitter')).default()
    const otp = make()
    await esm.create(otp)
    assert.strictEqual(await esm.validate(otp), true)
  })

  it('lets exactly one of many concurrent validations succeed', async () => {
    const otp = make()
    await one.create(pool, otp)
    const results = await Promise.all(Array.from({ length: 20 }, () => one.validate(pool, otp)))
    assert.strictEqual(results.filter(Boolean).length, 1)
  })

  it('consumes every stored copy of a repeated code', async () => {
    const otp = make()
    await one.create(pool, otp)
    await one.create(pool, otp)
    assert.strictEqual(await one.validateStatus(pool, otp), 'ok')
    assert.strictEqual(await one.validateStatus(pool, otp), 'not_found')
  })

  it('takes part in the caller\'s transaction', async () => {
    const otp = make()
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await one.create(client, otp)
      await client.query('ROLLBACK')
    } finally {
      client.release()
    }
    assert.strictEqual(await one.validateStatus(pool, otp), 'not_found')
  })

  it('rejects expired codes, and purges only those', async () => {
    const old = new Date(Date.now() - 61_000)
    const expired = make(old)
    await one.create(pool, expired)
    assert.strictEqual(await one.validateStatus(pool, expired), 'expired')

    const fresh = make()
    await one.create(pool, make(old))
    await one.create(pool, fresh)
    assert.strictEqual(await purgeExpiredPostgresOtps(pool), 1)
    assert.strictEqual(await one.validateStatus(pool, fresh), 'ok')
  })
})
