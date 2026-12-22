const assert = require('assert')
const proxyquire = require('proxyquire')

const OneHitter = require('../dist/cjs/onehitter.js').default
const { isD1Client, isMongoClient, isPgClient } = require('../dist/cjs/db/index.js')
const MODULE_PATH = '../dist/cjs/db/postgres-functions.js'
const fns = require(MODULE_PATH)

const ENV = ['OTP_POSTGRES_TABLE', 'OTP_POSTGRES_CONNECTION', 'OTP_EXPIRY', 'OTP_DB_DRIVER']

function fakeClient(result = { rows: [], rowCount: 0 }) {
  const calls = []
  return { calls, async query(text, values) { calls.push({ text, values }); return result } }
}

describe('postgres-functions (unit, fake client)', () => {
  let saved
  beforeEach(() => {
    saved = ENV.map((k) => [k, process.env[k]])
    ENV.forEach((k) => delete process.env[k])
  })
  afterEach(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })

  it('never sends the plaintext contact or code to the database', async () => {
    const client = fakeClient({ rows: [{ id: '1' }] })
    await fns.otpCreate(client, { contact: 'a@b.com', otp: '123456', createdAt: new Date() })
    await fns.otpValidateWithStatus(client, { contact: 'a@b.com', otp: '123456' })
    const sent = JSON.stringify(client.calls)
    assert.ok(!sent.includes('a@b.com') && !sent.includes('123456'))
  })

  it('reports ok, expired and not_found', async () => {
    const createdAt = new Date('2020-01-01T00:00:00Z')
    const otp = { contact: 'a', otp: '1' }
    const at = (s) => new Date(createdAt.getTime() + s * 1000)
    const row = fakeClient({ rows: [{ created_at: createdAt }] })
    assert.strictEqual(await fns.otpValidateWithStatus(row, otp, at(60), 60), 'ok')
    assert.strictEqual(await fns.otpValidateWithStatus(row, otp, at(61), 60), 'expired')
    assert.strictEqual(await fns.otpValidateWithStatus(fakeClient(), otp), 'not_found')
  })

  it('expires after 30 minutes when OTP_EXPIRY is unset or empty', async () => {
    const createdAt = new Date('2020-01-01T00:00:00Z')
    const row = fakeClient({ rows: [{ created_at: createdAt }] })
    for (const v of [undefined, '']) {
      if (v !== undefined) process.env.OTP_EXPIRY = v
      assert.strictEqual(await fns.otpValidateWithStatus(row, { contact: 'a', otp: '1' }, new Date('2020-01-01T00:30:01Z')), 'expired')
    }
  })

  it('accepts schema-qualified tables and rejects anything that is not an identifier', async () => {
    const client = fakeClient()
    process.env.OTP_POSTGRES_TABLE = 'auth.otps'
    await fns.purgeExpiredPostgresOtps(client)
    assert.ok(client.calls[0].text.includes('"auth"."otps"'))
    for (const bad of ['otp; DROP TABLE users', 'a"b', 'a.b.c', '1otp', 'x'.repeat(45)]) {
      process.env.OTP_POSTGRES_TABLE = bad
      await assert.rejects(fns.purgeExpiredPostgresOtps(client), /Invalid OTP_POSTGRES_TABLE/)
    }
    assert.strictEqual(client.calls.length, 1)
  })

  it('uses a passed client whatever OTP_DB_DRIVER says', async () => {
    process.env.OTP_DB_DRIVER = 'mongodb'
    const client = fakeClient({ rows: [{ id: '7' }] })
    const res = await new OneHitter().create(client, { contact: 'a', otp: '1', createdAt: new Date() })
    assert.strictEqual(res.insertedId, '7')
  })

  it('tells Mongo, pg and D1 clients apart', () => {
    assert.ok(isPgClient(fakeClient()) && !isMongoClient(fakeClient()))
    assert.ok(isMongoClient({ db() {} }) && !isPgClient({ db() {} }))
    // Current D1 bindings also have query()
    const d1 = { prepare() {}, batch() {}, query() {} }
    assert.ok(isD1Client(d1) && !isPgClient(d1))
    assert.ok(!isPgClient({ contact: 'a', otp: '1' }) && !isPgClient(undefined))
  })

  it('opens one pool for concurrent callers, and fails clearly without a connection', async () => {
    let pools = 0
    class Pool { constructor() { pools++ } on() {} }
    const { getPool } = proxyquire(MODULE_PATH, { pg: { Pool, '@noCallThru': true } })
    await assert.rejects(getPool(), /Missing OTP_POSTGRES_CONNECTION/)
    process.env.OTP_POSTGRES_CONNECTION = 'postgres://unit-test'
    const [a, b] = await Promise.all([getPool(), getPool()])
    assert.strictEqual(a, b)
    assert.strictEqual(pools, 1)
  })
})
