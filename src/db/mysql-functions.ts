import type { InsertOneResult } from 'mongodb'
import { computeOtpHash, computeContactId, parseTableName, resolveTtlSeconds, type MysqlClient, type OtpDoc, type ValidateStatus } from './shared.js'

const DEFAULT_TABLE = 'onehitter_otp'
const DEADLOCK_ERRNO = 1213
const MAX_ATTEMPTS = 5

let poolPromise: Promise<MysqlClient> | null = null

function tableName(): string {
  const { schema, base } = parseTableName('OTP_MYSQL_TABLE', DEFAULT_TABLE)
  return schema ? `\`${schema}\`.\`${base}\`` : `\`${base}\``
}

// Bundler-safe loader for the optional mysql2 dependency (see loadSqlite3)
async function loadMysql(): Promise<any> {
  try {
    if (eval('typeof require') === 'function') {
      const req = eval('require') as NodeRequire
      return req('mysql2/promise')
    }
    const mod = await eval("import('mysql2/promise')")
    return mod.default ?? mod
  } catch (err: any) {
    const message =
      err?.code === 'MODULE_NOT_FOUND' || err?.code === 'ERR_MODULE_NOT_FOUND'
        ? 'The mysql2 package is not installed. Install it with "npm install mysql2" to use OTP_DB_DRIVER=mysql.'
        : `Failed to load mysql2 driver: ${String(err)}`
    throw new Error(message)
  }
}

async function openPool(): Promise<MysqlClient> {
  const uri = process.env.OTP_MYSQL_CONNECTION
  if (!uri) {
    throw new Error('Missing OTP_MYSQL_CONNECTION: set it, or pass a mysql2 or mariadb pool or connection')
  }
  const mysql = await loadMysql()
  const pool = mysql.createPool({ uri })
  // Idle connections must not keep the process alive. mysql2's own idle cleanup
  // (maxIdle) runs on a timer that would do exactly that.
  pool.on('release', (connection: any) => connection.stream?.unref?.())
  pool.on('acquire', (connection: any) => connection.stream?.ref?.())
  return pool
}

/** Pool used when the caller does not pass a client. Created on first use. */
export function getPool(): Promise<MysqlClient> {
  if (!poolPromise) {
    poolPromise = openPool().catch((err) => {
      poolPromise = null
      throw err
    })
  }
  return poolPromise
}

/**
 * Run a statement and return its result header. mysql2 resolves to
 * [result, fields] and mariadb to the result itself.
 *
 * InnoDB can pick any statement as a deadlock victim and expects a retry. That
 * is only safe on a pool: on a single connection the deadlock has rolled back
 * the caller's whole transaction, so the error must reach the caller.
 */
async function run(client: MysqlClient, sql: string, values: unknown[] = []): Promise<{ affectedRows: number; insertId: number | bigint }> {
  const isPool = typeof (client as any).getConnection === 'function'
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await client.query(sql, values)
      return Array.isArray(res) ? res[0] : res
    } catch (err: any) {
      if (!isPool || err?.errno !== DEADLOCK_ERRNO || attempt >= MAX_ATTEMPTS) throw err
    }
  }
}

/** Create the OTP table if it does not exist. Safe to repeat. */
export async function ensureMysqlSchema(client: MysqlClient): Promise<void> {
  // created_at is milliseconds since the epoch, which avoids session time zones
  await run(client, `
    CREATE TABLE IF NOT EXISTS ${tableName()} (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      contact_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      created_at BIGINT NOT NULL,
      INDEX contact_hash_idx (contact_id, otp_hash),
      INDEX created_at_idx (created_at)
    ) ENGINE=InnoDB
  `)
}

/**
 * Delete expired OTPs and return how many were removed. MySQL has no TTL
 * indexes, so call this on a schedule.
 */
export async function purgeExpiredMysqlOtps(client: MysqlClient, ttlSeconds?: number): Promise<number> {
  const cutoff = Date.now() - resolveTtlSeconds(ttlSeconds) * 1000
  return (await run(client, `DELETE FROM ${tableName()} WHERE created_at < ?`, [cutoff])).affectedRows
}

export const otpCreate = async (client: MysqlClient, otp: OtpDoc): Promise<InsertOneResult<unknown>> => {
  const res = await run(client, `INSERT INTO ${tableName()} (contact_id, otp_hash, created_at) VALUES (?, ?, ?)`, [
    computeContactId(otp.contact),
    computeOtpHash(otp.contact, otp.otp),
    (otp.createdAt ?? new Date()).getTime(),
  ])
  // Shape it like a Mongo InsertOneResult enough for callers
  return { acknowledged: true, insertedId: res.insertId } as unknown as InsertOneResult<unknown>
}

/**
 * Atomically validate and consume an OTP. MySQL has no DELETE ... RETURNING, so
 * the affected row count decides: only one concurrent caller can delete a row.
 */
export const otpValidateWithStatus = async (
  client: MysqlClient,
  otp: Pick<OtpDoc, 'contact' | 'otp'>,
  now: Date = new Date(),
  ttlSeconds?: number,
): Promise<ValidateStatus> => {
  const match = `DELETE FROM ${tableName()} WHERE contact_id = ? AND otp_hash = ? AND created_at`
  const cutoff = now.getTime() - resolveTtlSeconds(ttlSeconds) * 1000
  const values = [computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp), cutoff]

  if ((await run(client, `${match} >= ?`, values)).affectedRows > 0) return 'ok'
  if ((await run(client, `${match} < ?`, values)).affectedRows > 0) return 'expired'
  return 'not_found'
}
