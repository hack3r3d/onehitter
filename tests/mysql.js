const assert = require('assert')
const path = require('path')
const execFile = require('util').promisify(require('child_process').execFile)
const { skipIfNoMysqlConnection } = require('./helpers/gating')

const OneHitter = require('../dist/cjs/onehitter.js').default
const { ensureMysqlSchema, purgeExpiredMysqlOtps } = require('../dist/cjs/db/mysql.js')
const { getPool } = require('../dist/cjs/db/mysql-functions.js')

const contact = 'mysql-user@test.local'
const ENV = { OTP_MYSQL_TABLE: 'onehitter_test_otp', OTP_EXPIRY: '60', OTP_DB_DRIVER: 'mysql' }
const one = new OneHitter()
const make = (createdAt = new Date()) => ({ contact, otp: one.make(), createdAt })

const drivers = {
  mysql2: (uri) => require('mysql2/promise').createPool({ uri, connectionLimit: 10 }),
  mariadb: async (uri) => {
    const u = new URL(uri)
    return (await import('mariadb')).createPool({
      host: u.hostname, port: Number(u.port), user: u.username, password: u.password,
      database: u.pathname.slice(1), connectionLimit: 10, allowPublicKeyRetrieval: true,
    })
  },
}

for (const [name, createPool] of Object.entries(drivers)) {
  describe(`OneHitter (MySQL/MariaDB, ${name} driver)`, () => {
    let pool
    let saved

    before(async function () {
      skipIfNoMysqlConnection(this)
      saved = Object.keys(ENV).map((k) => [k, process.env[k]])
      Object.assign(process.env, ENV)
      pool = await createPool(process.env.OTP_MYSQL_CONNECTION)
      // Several instances starting at once must not collide
      await Promise.all(Array.from({ length: 8 }, () => ensureMysqlSchema(pool)))
    })

    beforeEach(() => pool.query('DELETE FROM onehitter_test_otp'))

    after(async () => {
      if (!pool) return
      await pool.query('DROP TABLE IF EXISTS onehitter_test_otp')
      await pool.end()
      for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
    })

    it('validates once', async () => {
      const otp = make()
      const res = await one.create(pool, otp)
      assert.ok(res.insertedId > 0)
      assert.strictEqual(await one.validateStatus(pool, { contact, otp: 'wrong' }), 'not_found')
      assert.strictEqual(await one.validateStatus(pool, { contact: 'other@test.local', otp: otp.otp }), 'not_found')
      assert.strictEqual(await one.validateStatus(pool, otp), 'ok')
      assert.strictEqual(await one.validateStatus(pool, otp), 'not_found')
    })

    it('lets exactly one of many concurrent validations succeed', async () => {
      for (let round = 0; round < 20; round++) {
        const otp = make()
        await one.create(pool, otp)
        const results = await Promise.all(Array.from({ length: 20 }, () => one.validate(pool, otp)))
        assert.strictEqual(results.filter(Boolean).length, 1)
      }
    })

    it('survives creates, validations and purges running together', async () => {
      const old = () => new Date(Date.now() - 61_000)
      const work = Array.from({ length: 150 }, async (_, i) => {
        const fresh = make()
        const expired = make(old())
        await Promise.all([one.create(pool, fresh), one.create(pool, expired)])
        if (i % 5 === 0) await purgeExpiredMysqlOtps(pool)
        const [a, b] = await Promise.all([one.validateStatus(pool, fresh), one.validateStatus(pool, expired)])
        assert.strictEqual(a, 'ok')
        assert.notStrictEqual(b, 'ok')
      })
      await Promise.all(work)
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
      const connection = await pool.getConnection()
      try {
        await connection.beginTransaction()
        await one.create(connection, otp)
        await connection.rollback()
      } finally {
        await connection.release()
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
      assert.strictEqual(await purgeExpiredMysqlOtps(pool), 1)
      assert.strictEqual(await one.validateStatus(pool, fresh), 'ok')
    })

    if (name === 'mysql2') {
      it('works without a client using OTP_MYSQL_CONNECTION', async () => {
        const otp = make()
        await one.create(otp)
        assert.strictEqual(await one.validate(otp), true)
        await (await getPool()).end()
      })

      it('lets the process exit while its own pool is idle', async () => {
        const script = `
          const one = new (require('./dist/cjs/onehitter.js').default)()
          const otp = { contact: 'exit@test.local', otp: one.make() }
          one.create(otp).then(() => one.validate(otp)).then(() => one.validate(otp)).then((ok) => console.log(ok))
        `
        const { stdout } = await execFile(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), timeout: 10_000 })
        assert.strictEqual(stdout.trim(), 'false')
      })
    }
  })
}
