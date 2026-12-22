const assert = require('assert')
const net = require('net')
const nodemailer = require('nodemailer')
const proxyquire = require('proxyquire')

// Fresh modules, so the env below is read. SES must never be constructed here.
class SESv2Client { constructor() { throw new Error('SES must not be used') } }
function load() {
  const saved = { ...process.env }
  Object.assign(process.env, { OTP_URL: 'https://example.com', OTP_MESSAGE_FROM: 'from@example.com', OTP_MESSAGE_SUBJECT: 'Your code' })
  try {
    const pq = proxyquire.noPreserveCache()
    const config = pq('../dist/cjs/config.js', {})
    const sender = pq('../dist/cjs/sender.js', { './config.js': config, '@aws-sdk/client-sesv2': { SESv2Client, SendEmailCommand: class {} } })
    return pq('../dist/cjs/onehitter.js', { './config.js': config, './sender.js': sender }).default
  } finally {
    process.env = saved
  }
}

describe('mailer option', () => {
  let OneHitter
  before(() => { OneHitter = load() })

  it('passes the finished message to a function', async () => {
    const sent = []
    const one = new OneHitter({
      mailer: (m) => { sent.push(m) },
      message: { html: ({ otp }) => `<b>${otp}</b>` },
    })
    await one.send('to@example.com', '123456')
    assert.strictEqual(sent.length, 1)
    const { text, ...rest } = sent[0]
    assert.deepStrictEqual(rest, { from: 'from@example.com', to: 'to@example.com', subject: 'Your code', html: '<b>123456</b>' })
    assert.ok(text.includes('123456'))
  })

  it('waits for the mailer and reports its failure', async () => {
    let done = false
    const slow = new OneHitter({ mailer: async () => { await new Promise((r) => setTimeout(r, 20)); done = true } })
    await slow.send('to@example.com', '1')
    assert.ok(done)
    const failing = new OneHitter({ mailer: async () => { throw new Error('provider down') } })
    await assert.rejects(failing.send('to@example.com', '1'), /provider down/)
  })

  it('uses SES when no mailer is given', async () => {
    await assert.rejects(new OneHitter().send('to@example.com', '1'), /SES must not be used/)
  })

  it('delivers over SMTP with a Nodemailer transport', async () => {
    let received = ''
    const server = net.createServer((socket) => {
      let inData = false
      const say = (line) => socket.write(`${line}\r\n`)
      say('220 test')
      socket.on('data', (chunk) => {
        const input = chunk.toString()
        if (inData) {
          received += input
          if (received.endsWith('\r\n.\r\n')) { inData = false; say('250 accepted') }
          return
        }
        for (const line of input.split('\r\n').filter(Boolean)) {
          if (line === 'DATA') { inData = true; say('354 go') }
          else if (line === 'QUIT') { say('221 bye'); socket.end() }
          else say('250 ok')
        }
      })
      socket.on('error', () => {})
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    try {
      const mailer = nodemailer.createTransport({ host: '127.0.0.1', port: server.address().port, secure: false })
      await new OneHitter({ mailer }).send('to@example.com', '654321')
      assert.match(received, /^To: to@example\.com/m)
      assert.match(received, /^Subject: Your code/m)
      assert.ok(received.includes('654321'))
    } finally {
      server.close()
    }
  })
})
