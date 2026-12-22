const assert = require('assert')
const proxyquire = require('proxyquire')

const { currentDriver } = require('../dist/cjs/db/shared.js')
const { isD1Client, isMysqlClient, isPgClient } = require('../dist/cjs/db/index.js')
const MODULE_PATH = '../dist/cjs/db/mysql-functions.js'
const fns = require(MODULE_PATH)

const ENV = ['OTP_MYSQL_TABLE', 'OTP_MYSQL_CONNECTION', 'OTP_EXPIRY', 'OTP_DB_DRIVER']

// Each query takes the next result; an Error is thrown instead
function fakeClient(results, extra = {}) {
  const calls = []
  return {
    calls,
    async query(sql, values) {
      calls.push({ sql, values })
      const r = results.shift()
      if (r instanceof Error) throw r
      return r
    },
    async execute() {},
    ...extra,
  }
}
const deadlock = () => Object.assign(new Error('Deadlock found'), { errno: 1213 })
const deleted = (affectedRows) => [{ affectedRows }, undefined]
const otp = { contact: 'a@b.com', otp: '123456' }

describe('mysql-functions (unit, fake client)', () => {
  let saved
  beforeEach(() => {
    saved = ENV.map((k) => [k, process.env[k]])
    ENV.forEach((k) => delete process.env[k])
  })
  afterEach(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })

  it('reports ok, expired and not_found from mysql2 and mariadb results', async () => {
    assert.strictEqual(await fns.otpValidateWithStatus(fakeClient([deleted(1)]), otp), 'ok')
    assert.strictEqual(await fns.otpValidateWithStatus(fakeClient([deleted(0), deleted(1)]), otp), 'expired')
    assert.strictEqual(await fns.otpValidateWithStatus(fakeClient([deleted(0), deleted(0)]), otp), 'not_found')
    assert.strictEqual(await fns.otpValidateWithStatus(fakeClient([{ affectedRows: 1 }]), otp), 'ok')
  })

  it('never sends the plaintext contact or code to the database', async () => {
    const client = fakeClient([[{ insertId: 1 }], deleted(1)])
    await fns.otpCreate(client, { ...otp, createdAt: new Date() })
    await fns.otpValidateWithStatus(client, otp)
    const sent = JSON.stringify(client.calls)
    assert.ok(!sent.includes(otp.contact) && !sent.includes(otp.otp))
  })

  it('retries deadlocks on a pool, but not on a connection that may be in a transaction', async () => {
    const pool = fakeClient([deadlock(), deleted(1)], { getConnection() {} })
    assert.strictEqual(await fns.otpValidateWithStatus(pool, otp), 'ok')
    const connection = fakeClient([deadlock(), deleted(1)])
    await assert.rejects(fns.otpValidateWithStatus(connection, otp), /Deadlock/)
    const stuck = fakeClient(Array.from({ length: 10 }, deadlock), { getConnection() {} })
    await assert.rejects(fns.otpValidateWithStatus(stuck, otp), /Deadlock/)
    assert.strictEqual(stuck.calls.length, 5)
  })

  it('rejects table names that are not identifiers', async () => {
    const client = fakeClient([deleted(0)])
    process.env.OTP_MYSQL_TABLE = 'auth.otps'
    await fns.purgeExpiredMysqlOtps(client)
    assert.ok(client.calls[0].sql.includes('`auth`.`otps`'))
    process.env.OTP_MYSQL_TABLE = 'otp`; DROP TABLE users'
    await assert.rejects(fns.purgeExpiredMysqlOtps(client), /Invalid OTP_MYSQL_TABLE/)
  })

  it('selects the driver from the client or OTP_DB_DRIVER', () => {
    const client = fakeClient([])
    assert.ok(isMysqlClient(client) && !isPgClient(client) && !isD1Client(client))
    // Single mariadb connections also have prepare() and batch(), like D1
    const mariadb = fakeClient([], { prepare() {}, batch() {} })
    assert.ok(isMysqlClient(mariadb) && !isD1Client(mariadb))
    assert.ok(!isMysqlClient({ query() {} }) && isPgClient({ query() {} }))
    for (const d of ['mysql', 'mariadb']) {
      process.env.OTP_DB_DRIVER = d
      assert.strictEqual(currentDriver(), 'mysql')
    }
  })

  it('opens one pool for concurrent callers, and fails clearly without a connection', async () => {
    let pools = 0
    const stub = { createPool() { pools++; return { on() {} } }, '@noCallThru': true }
    const { getPool } = proxyquire(MODULE_PATH, { 'mysql2/promise': stub })
    await assert.rejects(getPool(), /Missing OTP_MYSQL_CONNECTION/)
    process.env.OTP_MYSQL_CONNECTION = 'mysql://unit-test'
    const [a, b] = await Promise.all([getPool(), getPool()])
    assert.strictEqual(a, b)
    assert.strictEqual(pools, 1)
  })
})
