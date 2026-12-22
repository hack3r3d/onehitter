import OneHitter from '../../../dist/esm/onehitter.js'
import { ensureD1Schema, purgeExpiredD1Otps } from '../../../dist/esm/db/d1.js'

const contact = 'd1-user@test.local'
const one = new OneHitter()
const make = (createdAt = new Date()) => ({ contact, otp: one.make(), createdAt })
const old = () => new Date(Date.now() - 61_000)

const scenarios = {
  async once(db) {
    const otp = make()
    const { insertedId } = await one.create(db, otp)
    return {
      inserted: insertedId > 0,
      wrongCode: await one.validateStatus(db, { contact, otp: 'wrong' }),
      wrongContact: await one.validateStatus(db, { contact: 'other@test.local', otp: otp.otp }),
      first: await one.validateStatus(db, otp),
      second: await one.validateStatus(db, otp),
    }
  },
  async concurrent(db) {
    const otp = make()
    await one.create(db, otp)
    const results = await Promise.all(Array.from({ length: 20 }, () => one.validate(db, otp)))
    return results.filter(Boolean).length
  },
  async repeated(db) {
    const otp = make()
    await one.create(db, otp)
    await one.create(db, otp)
    return [await one.validateStatus(db, otp), await one.validateStatus(db, otp)]
  },
  async expiry(db) {
    const expired = make(old())
    const fresh = make()
    await one.create(db, expired)
    const status = await one.validateStatus(db, expired)
    await one.create(db, make(old()))
    await one.create(db, fresh)
    return { status, purged: await purgeExpiredD1Otps(db), fresh: await one.validateStatus(db, fresh) }
  },
  async session(db) {
    const session = db.withSession('first-primary')
    const otp = make()
    await one.create(session, otp)
    return await one.validateStatus(session, otp)
  },
  async stored(db) {
    const otp = make()
    await one.create(db, otp)
    const rows = JSON.stringify((await db.prepare('SELECT * FROM otp').run()).results)
    return { rows: rows.length > 2, leaks: rows.includes(contact) || rows.includes(otp.otp) }
  },
}

// Captures the request to SES instead of sending it
async function email() {
  const realFetch = globalThis.fetch
  let sent
  globalThis.fetch = async (input, init) => {
    const req = new Request(input, init)
    const { Content } = await req.json()
    sent = {
      host: new URL(req.url).hostname,
      signedWithEnvKey: (req.headers.get('authorization') ?? '').includes('Credential=TESTKEY/'),
      hasCode: atob(Content.Raw.Data).includes('123456'),
    }
    return Response.json({ MessageId: 'test' })
  }
  try {
    await one.send('to@test.local', '123456')
    return sent
  } finally {
    globalThis.fetch = realFetch
  }
}

export default {
  async fetch(request, env) {
    try {
      if (new URL(request.url).pathname === '/email') return Response.json(await email())
      await ensureD1Schema(env.DB)
      await env.DB.prepare('DELETE FROM otp').run()
      return Response.json(await scenarios[new URL(request.url).pathname.slice(1)](env.DB))
    } catch (err) {
      return new Response(String(err?.stack ?? err), { status: 500 })
    }
  },
}
