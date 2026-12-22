import { createHash, createHmac } from 'crypto'
import type { MongoClient, InsertOneResult } from 'mongodb'

export type ValidateStatus = 'ok' | 'not_found' | 'expired'

export interface OtpDoc {
  contact: string
  otp: string
  createdAt: Date
}

/**
 * The part of a `pg` Pool, PoolClient or Client that OneHitter uses. Declared
 * structurally so that `pg` and its types stay optional.
 */
export interface PgClient {
  query(text: string, values?: any[]): Promise<{ rows: any[]; rowCount?: number | null }>
}

/**
 * The part of a Cloudflare D1 binding (or D1 session) that OneHitter uses.
 * Declared structurally so that Cloudflare's types stay optional.
 */
export interface D1Statement {
  bind(...values: any[]): D1Statement
  run(): Promise<{ results?: any[]; meta: any }>
}
export interface D1Client {
  prepare(query: string): D1Statement
  batch(statements: any[]): Promise<unknown>
}

/**
 * The part of a `mysql2/promise` or `mariadb` pool or connection that OneHitter
 * uses. `execute` is what tells it apart from a `pg` client.
 */
export interface MysqlClient {
  query(sql: string, values?: any): Promise<any>
  execute(sql: string, values?: any): Promise<any>
}

/**
 * The part of a `better-sqlite3` Database that OneHitter uses. `pragma` is what
 * tells it apart from a D1 binding or a `sqlite3` Database.
 */
export interface BetterSqlite3Client {
  prepare(sql: string): {
    all(...params: any[]): any[]
    run(...params: any[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  }
  exec(sql: string): unknown
  pragma(source: string): unknown
}

export type DbClient = MongoClient | PgClient | D1Client | MysqlClient | BetterSqlite3Client

/**
 * Read a table name from the environment. Table names cannot be query
 * parameters, so only plain identifiers are allowed. The length limit leaves
 * room for index suffixes within the 63 bytes Postgres allows.
 */
export function parseTableName(envName: string, defaultName: string): { schema?: string; base: string } {
  const m = /^(?:([A-Za-z_][A-Za-z0-9_]{0,62})\.)?([A-Za-z_][A-Za-z0-9_]{0,43})$/.exec(process.env[envName] || defaultName)
  if (!m) {
    throw new Error(`Invalid ${envName}: use "table" or "schema.table" with letters, digits and underscores (table name up to 44 characters)`)
  }
  return { schema: m[1], base: m[2] }
}

// Same default as the email text and the MongoDB TTL index helper
const DEFAULT_TTL_SECONDS = 1800

/** OTP lifetime: OTP_EXPIRY, then the caller's value, then 30 minutes. */
export function resolveTtlSeconds(ttlSeconds?: number): number {
  const env = Number(process.env.OTP_EXPIRY)
  if (Number.isFinite(env) && env > 0) return env
  return ttlSeconds && ttlSeconds > 0 ? ttlSeconds : DEFAULT_TTL_SECONDS
}

export function currentDriver(): DbAdapter['name'] {
  const d = (process.env.OTP_DB_DRIVER) as any
  if (d === 'mysql' || d === 'mariadb') return 'mysql'
  return d === 'sqlite' || d === 'postgres' || d === 'd1' ? d : 'mongodb'
}
export const SQLITE_PATH: string = process.env.SQLITE_PATH ?? ':memory:'

export interface DbAdapter {
  readonly name: 'mongodb' | 'sqlite' | 'postgres' | 'd1' | 'mysql' | 'better-sqlite3'
  create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>>
  validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus>
}

export const computeOtpHash = (contact: string, otp: string, opts?: { salt?: string }): string => {
  const pepper = process.env.OTP_PEPPER || ''
  const salt = opts?.salt || ''

  // In production, require a pepper to mitigate trivial OTP brute force
  const allowInsecure = process.env.ONEHITTER_ALLOW_INSECURE_HASH === 'true'
  if (process.env.NODE_ENV === 'production' && !pepper && !allowInsecure) {
    throw new Error('Security requirement: OTP_PEPPER must be set in production to HMAC-protect OTP hashes (override with ONEHITTER_ALLOW_INSECURE_HASH=true for non-prod-like runs)')
  }

  const message = salt ? `${contact}|${otp}|${salt}` : `${contact}|${otp}`
  if (pepper) {
    // Use HMAC-SHA256 when a pepper (shared secret) is provided
    return createHmac('sha256', pepper).update(message, 'utf8').digest('hex')
  }
  // Fallback to SHA-256 if no pepper provided (non-production only)
  return createHash('sha256').update(message, 'utf8').digest('hex')
}

/**
 * Deterministic contact identifier used in storage.
 *
 * This function derives a pseudonymous ID from the contact string using the
 * same peppered HMAC/Hash strategy as `computeOtpHash`, but without the OTP
 * component. It allows equality comparison (lookups) without storing the
 * original contact value in the database.
 */
export const computeContactId = (contact: string, opts?: { salt?: string }): string => {
  const pepper = process.env.OTP_PEPPER || ''
  const salt = opts?.salt || ''

  const allowInsecure = process.env.ONEHITTER_ALLOW_INSECURE_HASH === 'true'
  if (process.env.NODE_ENV === 'production' && !pepper && !allowInsecure) {
    throw new Error('Security requirement: OTP_PEPPER must be set in production to HMAC-protect contact identifiers and OTP hashes (override with ONEHITTER_ALLOW_INSECURE_HASH=true for non-prod-like runs)')
  }

  const message = salt ? `${contact}|${salt}` : contact

  if (pepper) {
    return createHmac('sha256', pepper).update(message, 'utf8').digest('hex')
  }
  return createHash('sha256').update(message, 'utf8').digest('hex')
}
