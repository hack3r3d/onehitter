import type { InsertOneResult } from 'mongodb'
import { SQLITE_PATH, computeOtpHash, computeContactId, resolveTtlSeconds, type OtpDoc, type ValidateStatus } from './shared.js'
import { SQLITE_SCHEMA } from './sqlite-schema.js'

let dbPromise: Promise<any> | null = null

// Bundler-safe loader for optional sqlite3 dependency.
// Going through eval prevents bundlers from eagerly resolving the sqlite3
// module when the SQLite driver is not used (e.g. when OTP_DB_DRIVER=mongodb).
// `require` only exists in the CommonJS build; the ESM build uses import().
async function loadSqlite3(): Promise<any> {
  try {
    if (eval('typeof require') === 'function') {
      const req = eval('require') as NodeRequire
      return req('sqlite3')
    }
    const mod = await eval("import('sqlite3')")
    return mod.default ?? mod
  } catch (err: any) {
    // Provide a clear error when the SQLite driver is selected but sqlite3
    // is not installed in the host application.
    const message =
      err?.code === 'MODULE_NOT_FOUND' || err?.code === 'ERR_MODULE_NOT_FOUND'
        ? 'The sqlite3 package is not installed. Install it with "npm install sqlite3" to use OTP_DB_DRIVER=sqlite.'
        : `Failed to load sqlite3 driver: ${String(err)}`
    throw new Error(message)
  }
}

async function openDb(): Promise<any> {
  // Lazy-load sqlite3 only when the SQLite driver is actually used
  const sqlite3 = await loadSqlite3()
  // Without callbacks sqlite3 emits an unhandled 'error' event, which would
  // take down the host process, so every step here must pass one.
  const db: any = await new Promise((resolve, reject) => {
    const handle = new sqlite3.Database(SQLITE_PATH, (err: any) => (err ? reject(err) : resolve(handle)))
  })
  try {
    for (const sql of SQLITE_SCHEMA) {
      await new Promise<void>((resolve, reject) => {
        db.run(sql, (err: any) => (err ? reject(err) : resolve()))
      })
    }
  } catch (err) {
    db.close(() => {})
    throw err
  }
  return db
}

// Cache the promise, not the handle, so concurrent first calls share one database
function getDb(): Promise<any> {
  if (!dbPromise) {
    dbPromise = openDb().catch((err) => {
      dbPromise = null
      throw err
    })
  }
  return dbPromise
}

export const otpCreate = async (otp: OtpDoc): Promise<InsertOneResult<unknown>> => {
  const database = await getDb()
  const createdAt = otp.createdAt ? otp.createdAt.getTime() : Date.now()
  const otpHash = computeOtpHash(otp.contact, otp.otp)
  const contactId = computeContactId(otp.contact)

  return await new Promise((resolve, reject) => {
    database.run(
      'INSERT INTO otp (contactId, otpHash, createdAt) VALUES (?, ?, ?)',
      [contactId, otpHash, createdAt],
      function (this: any, err: any) {
        if (err) return reject(err)
        // Shape it like a Mongo InsertOneResult enough for callers
        resolve({ acknowledged: true, insertedId: this.lastID } as unknown as InsertOneResult<unknown>)
      },
    )
  })
}

export const otpValidateWithStatus = async (
  otp: Pick<OtpDoc, 'contact' | 'otp'>,
  now: Date = new Date(),
  ttlSeconds?: number,
): Promise<ValidateStatus> => {
  const database = await getDb()
  const otpHash = computeOtpHash(otp.contact, otp.otp)
  const contactId = computeContactId(otp.contact)

  return await new Promise<ValidateStatus>((resolve, reject) => {
    // Single-statement atomicity: select the newest id, then conditionally delete it.
    // We avoid explicit BEGIN/COMMIT to prevent nested transaction errors under concurrency.
    database.get(
      'SELECT id, createdAt FROM otp WHERE contactId = ? AND otpHash = ? ORDER BY id DESC LIMIT 1',
      [contactId, otpHash],
      function (err: any, row: any) {
        if (err) return reject(err)
        if (!row) return resolve('not_found')

        const id = row.id as number
        const createdAtMs = Number(row.createdAt)
        database.run('DELETE FROM otp WHERE id = ?', [id], function (this: any, delErr: any) {
          if (delErr) return reject(delErr)
          // If another concurrent validator deleted it first, changes will be 0
          if (this.changes !== 1) return resolve('not_found')

          const ageMs = now.getTime() - createdAtMs
          return resolve(ageMs > resolveTtlSeconds(ttlSeconds) * 1000 ? 'expired' : 'ok')
        })
      },
    )
  })
}
