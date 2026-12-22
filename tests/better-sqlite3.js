const assert = require('assert')
const { execFile } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { promisify } = require('util')
const Database = require('better-sqlite3')

const OneHitter = require('../dist/cjs/onehitter.js').default
const { ensureBetterSqlite3Schema, purgeExpiredBetterSqlite3Otps } = require('../dist/cjs/db/better-sqlite3.js')

describe('OneHitter (better-sqlite3)', () => {
  const ENV = ['OTP_DB_DRIVER', 'OTP_EXPIRY']
  const contact = 'user@test.local'
  const HOUR = 60 * 60 * 1000
  let saved, db, one

  beforeEach(() => {
    saved = ENV.map((k) => [k, process.env[k]])
    // The client must win over the environment
    process.env.OTP_DB_DRIVER = 'mongodb'
    process.env.OTP_EXPIRY = '1800'
    db = new Database(':memory:')
    ensureBetterSqlite3Schema(db)
    one = new OneHitter()
  })
  afterEach(() => {
    db.close()
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })

  const add = (otp, createdAt = new Date()) => one.create(db, { contact, otp, createdAt })
  const check = (otp, who = contact) => one.validateStatus(db, { contact: who, otp })
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM otp').get().n

  it('validates once, for the right contact and code only', async () => {
    const res = await add('123456')
    assert.strictEqual(res.insertedId, 1)
    assert.strictEqual(await check('000000'), 'not_found')
    assert.strictEqual(await check('123456', 'other@test.local'), 'not_found')
    assert.strictEqual(await one.validate(db, { contact, otp: '123456' }), true)
    assert.strictEqual(await check('123456'), 'not_found')
  })

  it('stores neither the contact nor the code', async () => {
    await add('123456')
    const row = JSON.stringify(db.prepare('SELECT contactId, otpHash FROM otp').get())
    assert.ok(!row.includes(contact) && !row.includes('123456'))
  })

  it('consumes every copy of a code stored twice', async () => {
    await add('123456', new Date(Date.now() - HOUR))
    await add('123456')
    assert.strictEqual(await check('123456'), 'ok')
    assert.strictEqual(await check('123456'), 'not_found')
  })

  it('reports and removes an expired code', async () => {
    await add('123456', new Date(Date.now() - HOUR))
    assert.strictEqual(await check('123456'), 'expired')
    assert.strictEqual(count(), 0)
  })

  it('works on a database that returns BigInt', async () => {
    db.defaultSafeIntegers(true)
    await add('123456')
    assert.strictEqual(await check('123456'), 'ok')
    await add('123456', new Date(Date.now() - HOUR))
    assert.strictEqual(purgeExpiredBetterSqlite3Otps(db), 1)
  })

  it('purges only expired codes, and the schema helper is repeatable', async () => {
    await add('111111', new Date(Date.now() - HOUR))
    await add('222222')
    ensureBetterSqlite3Schema(db)
    assert.strictEqual(purgeExpiredBetterSqlite3Otps(db), 1)
    assert.strictEqual(await check('222222'), 'ok')
  })

  it('rejects when the table is missing', async () => {
    const empty = new Database(':memory:')
    await assert.rejects(one.create(empty, { contact, otp: '1', createdAt: new Date() }), /no such table/)
    empty.close()
  })

  it('lets only one of several processes use a code', async function () {
    this.timeout(20000)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onehitter-'))
    const file = path.join(dir, 'otp.db')
    const shared = new Database(file)
    try {
      ensureBetterSqlite3Schema(shared)
      const codes = Array.from({ length: 50 }, (_, i) => String(100000 + i))
      for (const otp of codes) await one.create(shared, { contact, otp, createdAt: new Date() })
      const script = `
        const Database = require('better-sqlite3')
        const OneHitter = require('./dist/cjs/onehitter.js').default
        const db = new Database(process.argv[1]), one = new OneHitter()
        ;(async () => {
          let ok = 0
          for (const otp of ${JSON.stringify(codes)}) if (await one.validate(db, { contact: '${contact}', otp })) ok++
          console.log(ok)
        })()`
      const runs = await Promise.all([1, 2, 3, 4].map(() =>
        promisify(execFile)(process.execPath, ['-e', script, file], { cwd: path.join(__dirname, '..') })))
      assert.strictEqual(runs.reduce((n, r) => n + Number(r.stdout), 0), codes.length)
    } finally {
      shared.close()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
