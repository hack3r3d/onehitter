const assert = require('assert')
const path = require('path')

const OneHitter = require('../dist/cjs/onehitter.js').default

// Runs the ESM build in the real Workers runtime with a local D1 database.
// Nothing leaves this machine.
describe('OneHitter (Cloudflare D1)', function () {
  this.timeout(60_000)
  let server

  before(async function () {
    const [major, minor] = process.versions.node.split('.').map(Number)
    if (major < 22 || (major === 22 && minor < 19)) {
      console.warn('[SKIP] D1 tests: wrangler needs Node 22.19 or newer.')
      this.skip()
    }
    process.env.WRANGLER_SEND_METRICS = 'false'
    const { createTestHarness } = require('wrangler')
    server = createTestHarness({
      workers: [{ configPath: path.join(__dirname, 'fixtures', 'd1-worker', 'wrangler.jsonc') }],
    })
    await server.listen()
  })

  after(async () => { if (server) await server.close() })

  async function run(name) {
    const res = await server.fetch(`/${name}`)
    const body = await res.text()
    assert.strictEqual(res.status, 200, body)
    return JSON.parse(body)
  }

  it('validates once', async () => {
    assert.deepStrictEqual(await run('once'), {
      inserted: true, wrongCode: 'not_found', wrongContact: 'not_found', first: 'ok', second: 'not_found',
    })
  })

  it('lets exactly one of many concurrent validations succeed', async () => {
    assert.strictEqual(await run('concurrent'), 1)
  })

  it('consumes every stored copy of a repeated code', async () => {
    assert.deepStrictEqual(await run('repeated'), ['ok', 'not_found'])
  })

  it('rejects expired codes, and purges only those', async () => {
    assert.deepStrictEqual(await run('expiry'), { status: 'expired', purged: 1, fresh: 'ok' })
  })

  it('accepts a D1 session', async () => {
    assert.strictEqual(await run('session'), 'ok')
  })

  it('sends email through SES with credentials from the environment', async () => {
    assert.deepStrictEqual(await run('email'), {
      host: 'email.us-east-1.amazonaws.com', signedWithEnvKey: true, hasCode: true,
    })
  })

  it('never stores the plaintext contact or code', async () => {
    assert.deepStrictEqual(await run('stored'), { rows: true, leaks: false })
  })
})

describe('D1 driver without a binding', () => {
  it('explains that the binding must be passed', async () => {
    const prev = process.env.OTP_DB_DRIVER
    process.env.OTP_DB_DRIVER = 'd1'
    try {
      await assert.rejects(new OneHitter().create({ contact: 'a', otp: '1' }), /requires the D1 binding/)
    } finally {
      if (prev === undefined) delete process.env.OTP_DB_DRIVER
      else process.env.OTP_DB_DRIVER = prev
    }
  })
})
