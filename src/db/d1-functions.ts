import type { InsertOneResult } from 'mongodb'
import { computeOtpHash, computeContactId, resolveTtlSeconds, type D1Client, type OtpDoc, type ValidateStatus } from './shared.js'
import { SQLITE_SCHEMA } from './sqlite-schema.js'

/** Create the OTP table and its indexes if they do not exist. Safe to repeat. */
export async function ensureD1Schema(db: D1Client): Promise<void> {
  await db.batch(SQLITE_SCHEMA.map((sql) => db.prepare(sql)))
}

/**
 * Delete expired OTPs and return how many were removed. D1 has no TTL indexes,
 * so call this on a schedule, for example from a Cron Trigger.
 */
export async function purgeExpiredD1Otps(db: D1Client, ttlSeconds?: number): Promise<number> {
  const cutoff = Date.now() - resolveTtlSeconds(ttlSeconds) * 1000
  const res = await db.prepare('DELETE FROM otp WHERE createdAt < ?').bind(cutoff).run()
  return res.meta.changes
}

export const otpCreate = async (db: D1Client, otp: OtpDoc): Promise<InsertOneResult<unknown>> => {
  const res = await db
    .prepare('INSERT INTO otp (contactId, otpHash, createdAt) VALUES (?, ?, ?)')
    .bind(computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp), (otp.createdAt ?? new Date()).getTime())
    .run()
  // Shape it like a Mongo InsertOneResult enough for callers
  return { acknowledged: true, insertedId: res.meta.last_row_id } as unknown as InsertOneResult<unknown>
}

/**
 * Atomically validate and consume an OTP. A single DELETE ... RETURNING means
 * concurrent callers cannot both receive the row.
 */
export const otpValidateWithStatus = async (
  db: D1Client,
  otp: Pick<OtpDoc, 'contact' | 'otp'>,
  now: Date = new Date(),
  ttlSeconds?: number,
): Promise<ValidateStatus> => {
  const { results } = await db
    .prepare('DELETE FROM otp WHERE contactId = ? AND otpHash = ? RETURNING createdAt')
    .bind(computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp))
    .run()
  if (!results || results.length === 0) return 'not_found'

  // The same code can be stored twice for one contact; the newest decides
  const newest = Math.max(...results.map((r) => Number(r.createdAt)))
  return now.getTime() - newest > resolveTtlSeconds(ttlSeconds) * 1000 ? 'expired' : 'ok'
}
