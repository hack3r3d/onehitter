import type { InsertOneResult } from 'mongodb'
import { computeOtpHash, computeContactId, resolveTtlSeconds, type OtpDoc, type PgClient, type ValidateStatus } from './shared.js'

const DEFAULT_TABLE = 'onehitter_otp'

let poolPromise: Promise<PgClient> | null = null

// Table names cannot be query parameters, so only plain identifiers are allowed.
// The length limit leaves room for index suffixes within Postgres' 63 bytes.
function tableNames(): { table: string; base: string } {
  const raw = process.env.OTP_POSTGRES_TABLE || DEFAULT_TABLE
  const m = /^(?:([A-Za-z_][A-Za-z0-9_]{0,62})\.)?([A-Za-z_][A-Za-z0-9_]{0,43})$/.exec(raw)
  if (!m) {
    throw new Error('Invalid OTP_POSTGRES_TABLE: use "table" or "schema.table" with letters, digits and underscores (table name up to 44 characters)')
  }
  const [, schema, base] = m
  return { table: schema ? `"${schema}"."${base}"` : `"${base}"`, base }
}

// Bundler-safe loader for the optional pg dependency (see loadSqlite3)
async function loadPg(): Promise<any> {
  try {
    if (eval('typeof require') === 'function') {
      const req = eval('require') as NodeRequire
      return req('pg')
    }
    const mod = await eval("import('pg')")
    return mod.default ?? mod
  } catch (err: any) {
    const message =
      err?.code === 'MODULE_NOT_FOUND' || err?.code === 'ERR_MODULE_NOT_FOUND'
        ? 'The pg package is not installed. Install it with "npm install pg" to use OTP_DB_DRIVER=postgres.'
        : `Failed to load pg driver: ${String(err)}`
    throw new Error(message)
  }
}

async function openPool(): Promise<PgClient> {
  const connectionString = process.env.OTP_POSTGRES_CONNECTION
  if (!connectionString) {
    throw new Error('Missing OTP_POSTGRES_CONNECTION: set it, or pass a pg Pool or Client')
  }
  const pg = await loadPg()
  const pool = new pg.Pool({ connectionString, allowExitOnIdle: true })
  // pg already discards broken idle connections; without a listener the error
  // event would crash the process.
  pool.on('error', () => {})
  return pool
}

/** Pool used when the caller does not pass a client. Created on first use. */
export function getPool(): Promise<PgClient> {
  if (!poolPromise) {
    poolPromise = openPool().catch((err) => {
      poolPromise = null
      throw err
    })
  }
  return poolPromise
}

/**
 * Create the OTP table and its indexes if they do not exist.
 * Safe to run repeatedly and from several instances at once.
 */
export async function ensurePostgresSchema(client: PgClient): Promise<void> {
  const { table, base } = tableNames()
  // Sent as one query so it runs in a single transaction. The lock is needed
  // because concurrent CREATE ... IF NOT EXISTS statements can still collide.
  await client.query(`
    SELECT pg_advisory_xact_lock(hashtext('onehitter_schema'));
    CREATE TABLE IF NOT EXISTS ${table} (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      contact_id TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "${base}_contact_hash_idx" ON ${table} (contact_id, otp_hash);
    CREATE INDEX IF NOT EXISTS "${base}_created_at_idx" ON ${table} (created_at);
  `)
}

/**
 * Delete expired OTPs and return how many were removed. Postgres has no TTL
 * indexes, so call this on a schedule.
 */
export async function purgeExpiredPostgresOtps(client: PgClient, ttlSeconds?: number): Promise<number> {
  const cutoff = new Date(Date.now() - resolveTtlSeconds(ttlSeconds) * 1000)
  const res = await client.query(`DELETE FROM ${tableNames().table} WHERE created_at < $1`, [cutoff])
  return res.rowCount ?? 0
}

export const otpCreate = async (client: PgClient, otp: OtpDoc): Promise<InsertOneResult<unknown>> => {
  const res = await client.query(
    `INSERT INTO ${tableNames().table} (contact_id, otp_hash, created_at) VALUES ($1, $2, $3) RETURNING id`,
    [computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp), otp.createdAt ?? new Date()],
  )
  // Shape it like a Mongo InsertOneResult enough for callers
  return { acknowledged: true, insertedId: res.rows[0].id } as unknown as InsertOneResult<unknown>
}

/**
 * Atomically validate and consume an OTP. A single DELETE ... RETURNING means
 * concurrent callers cannot both receive the row.
 */
export const otpValidateWithStatus = async (
  client: PgClient,
  otp: Pick<OtpDoc, 'contact' | 'otp'>,
  now: Date = new Date(),
  ttlSeconds?: number,
): Promise<ValidateStatus> => {
  const res = await client.query(
    `DELETE FROM ${tableNames().table} WHERE contact_id = $1 AND otp_hash = $2 RETURNING created_at`,
    [computeContactId(otp.contact), computeOtpHash(otp.contact, otp.otp)],
  )
  if (res.rows.length === 0) return 'not_found'

  // The same code can be stored twice for one contact; the newest decides
  const newest = Math.max(...res.rows.map((r) => new Date(r.created_at).getTime()))
  return now.getTime() - newest > resolveTtlSeconds(ttlSeconds) * 1000 ? 'expired' : 'ok'
}
