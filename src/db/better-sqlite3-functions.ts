import type { InsertOneResult } from 'mongodb'
import { computeOtpHash, computeContactId, resolveTtlSeconds, type BetterSqlite3Client, type OtpDoc, type ValidateStatus } from './shared.js'
import { SQLITE_SCHEMA } from './sqlite-schema.js'

/** Create the OTP table and its indexes if they do not exist. Safe to repeat. */
export function ensureBetterSqlite3Schema(db: BetterSqlite3Client): void {
  db.exec(SQLITE_SCHEMA.join(';\n'))
}

/**
 * Delete expired OTPs and return how many were removed. SQLite has no TTL
 * indexes, so call this on a schedule.
 */
export function purgeExpiredBetterSqlite3Otps(db: BetterSqlite3Client, ttlSeconds?: number): number {
  const cutoff = Date.now() - resolveTtlSeconds(ttlSeconds) * 1000
  return Number(db.prepare('DELETE FROM otp WHERE createdAt < ?').run(cutoff).changes)
}

export const otpCreate = async (db: BetterSqlite3Client, otp: OtpDoc): Promise<InsertOneResult<unknown>> => {
  const res = db
    .prepare('INSERT INTO otp (contactId, otpHash, createdAt) VALUES (?, ?, ?)')
    .run(computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp), (otp.createdAt ?? new Date()).getTime())
  // Shape it like a Mongo InsertOneResult enough for callers
  return { acknowledged: true, insertedId: res.lastInsertRowid } as unknown as InsertOneResult<unknown>
}

/**
 * Atomically validate and consume an OTP. A single DELETE ... RETURNING means
 * concurrent callers, including other processes, cannot both receive the row.
 */
export const otpValidateWithStatus = async (
  db: BetterSqlite3Client,
  otp: Pick<OtpDoc, 'contact' | 'otp'>,
  now: Date = new Date(),
  ttlSeconds?: number,
): Promise<ValidateStatus> => {
  const rows = db
    .prepare('DELETE FROM otp WHERE contactId = ? AND otpHash = ? RETURNING createdAt')
    .all(computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp))
  if (rows.length === 0) return 'not_found'

  // The same code can be stored twice for one contact; the newest decides
  const newest = Math.max(...rows.map((r) => Number(r.createdAt)))
  return now.getTime() - newest > resolveTtlSeconds(ttlSeconds) * 1000 ? 'expired' : 'ok'
}
