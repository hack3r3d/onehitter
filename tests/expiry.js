const assert = require('assert')
const { otpValidateWithStatus } = require('../dist/cjs/db/mongodb-functions.js')
const { resolveTtlSeconds } = require('../dist/cjs/db/shared.js')

const ENV = ['OTP_EXPIRY', 'OTP_MONGO_DATABASE', 'OTP_MONGO_COLLECTION']

describe('OTP expiry default', () => {
  let saved
  beforeEach(() => {
    saved = ENV.map((k) => [k, process.env[k]])
    process.env.OTP_MONGO_DATABASE = 'unit-test'
    process.env.OTP_MONGO_COLLECTION = 'otp'
  })
  afterEach(() => {
    for (const [k, v] of saved) v === undefined ? delete process.env[k] : (process.env[k] = v)
  })

  it('uses OTP_EXPIRY, then the argument, then 30 minutes', () => {
    process.env.OTP_EXPIRY = '60'
    assert.strictEqual(resolveTtlSeconds(5), 60)
    for (const invalid of ['', '0', '-1', 'abc']) {
      process.env.OTP_EXPIRY = invalid
      assert.strictEqual(resolveTtlSeconds(5), 5)
      assert.strictEqual(resolveTtlSeconds(), 1800)
    }
  })

  it('expires MongoDB codes after 30 minutes when OTP_EXPIRY is unset', async () => {
    delete process.env.OTP_EXPIRY
    const createdAt = new Date('2020-01-01T00:00:00Z')
    const client = { db: () => ({ collection: () => ({ findOneAndDelete: async () => ({ createdAt }) }) }) }
    const at = (iso) => otpValidateWithStatus(client, { contact: 'a', otp: '1' }, new Date(iso))
    assert.strictEqual(await at('2020-01-01T00:30:00Z'), 'ok')
    assert.strictEqual(await at('2020-01-01T00:30:01Z'), 'expired')
  })
})
