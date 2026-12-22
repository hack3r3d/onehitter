const assert = require('assert')
const path = require('path')
const dotenv = require('dotenv')
const fs = require('fs')
// Load integration env from .env.test only
const testEnvPath = path.resolve(__dirname, '..', '.env.test')
if (!fs.existsSync(testEnvPath)) {
  throw new Error('Missing .env.test: create one from .env.example before running Mongo integration tests')
}
dotenv.config({ path: testEnvPath })
const OneHitter = require('../dist/cjs/onehitter.js').default
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb')
const send = require('../dist/cjs/sender.js').default
const { skipIfNoMongoConnection, skipIfNotTestDatabase, skipIfEmailNotEnabled } = require('./helpers/gating')
let client
describe('OneHitter', () => {
    beforeEach(async function () {
        skipIfNoMongoConnection(this)
        skipIfNotTestDatabase(this)
        client = new MongoClient(process.env.OTP_MONGO_CONNECTION || '', {
            serverApi: {
                version: ServerApiVersion.v1,
                strict: true,
                deprecationErrors: true,
            },
        })
        await client.connect()
    })
    afterEach(async () => {
        if (client) await client.close()
    })
    describe('#validate', () => {
        it('validate', async() => {
            const onehitter = new OneHitter()
            const otp = { contact: process.env.OTP_MESSAGE_TEST_TO, otp: onehitter.make(), createdAt: new Date() }
            await onehitter.create(client, otp)
            const res = await onehitter.validate(client, otp)
            assert.equal(res, true)
        })
    })
    describe('#validate-fail', () => {
        it('validate', async() => {
            const onehitter = new OneHitter()
            const otp = { contact: process.env.OTP_MESSAGE_TEST_TO, otp: onehitter.make(), createdAt: new Date() }
            await onehitter.create(client, otp)
            otp.otp = 'lovely'
            const res = await onehitter.validate(client, otp)
            assert.equal(res, false)
        })
    })
    describe('#create', () => {
        it('create-success', async () => {
            const onehitter = new OneHitter()
            const res = await onehitter.create(client, { contact: process.env.OTP_MESSAGE_TEST_TO, otp: onehitter.make(), createdAt: new Date() })
            const insertId = res.insertedId
            assert.equal(ObjectId.isValid(insertId), true)
        })
    })
})

// Separate from the suite above because it does not need MongoDB
describe('OneHitter email', () => {
    describe('#send', () => {
        it('send-success', async function () {
            skipIfEmailNotEnabled(this)
            this.timeout(20000)
            if (!process.env.OTP_MESSAGE_TEST_TO || process.env.OTP_MESSAGE_TEST_TO.trim().length === 0) {
                throw new Error('OTP_MESSAGE_TEST_TO is not set; set it in .env.test to run the email test')
            }
            if (!process.env.OTP_MESSAGE_FROM || process.env.OTP_MESSAGE_FROM.trim().length === 0) {
                throw new Error('OTP_MESSAGE_FROM is not set; set a verified SES sender address')
            }
            const onehitter = new OneHitter()
            await send(process.env.OTP_MESSAGE_TEST_TO, onehitter.make(), process.env.OTP_URL, process.env.OTP_EXPIRY)
        })
    })
})
