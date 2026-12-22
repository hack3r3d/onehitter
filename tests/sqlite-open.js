const assert = require('assert')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const hasSqlite = (() => {
  try { require.resolve('sqlite3'); return true } catch { return false }
})()

// Runs in a child process: the bug this guards against killed the process.
;(hasSqlite ? describe : describe.skip)('sqlite3 driver open errors', function () {
  this.timeout(20000)
  let dir
  before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onehitter-')) })
  after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const run = (sqlitePath, body) =>
    execFileSync(process.execPath, ['-e', `
      const fs = require('fs')
      const one = new (require('./dist/cjs/onehitter.js').default)()
      const otp = { contact: 'a@test.local', otp: '123456', createdAt: new Date() }
      const code = (p) => p.then(() => 'ok', (e) => e.code)
      ;(async () => { ${body} })()`], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, OTP_DB_DRIVER: 'sqlite', SQLITE_PATH: sqlitePath },
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim()

  it('rejects when the database cannot be opened, then recovers', () => {
    const sub = path.join(dir, 'missing')
    const out = run(path.join(sub, 'otp.db'), `
      const first = [await code(one.create(otp)), await code(one.validate(otp))]
      fs.mkdirSync(${JSON.stringify(sub)})
      console.log([...first, await code(one.create(otp)), await one.validateStatus(otp)].join())`)
    assert.strictEqual(out, 'SQLITE_CANTOPEN,SQLITE_CANTOPEN,ok,ok')
  })

  it('rejects when the table cannot be created', () => {
    const file = path.join(dir, 'not-a-db')
    fs.writeFileSync(file, 'this is not a database file '.repeat(100))
    assert.strictEqual(run(file, 'console.log(await code(one.create(otp)))'), 'SQLITE_NOTADB')
  })
})
