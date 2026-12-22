import type { DbAdapter, DbClient } from './shared.js'
import { currentDriver } from './shared.js'
import { BetterSqlite3Adapter } from './better-sqlite3-adapter.js'
import { D1Adapter } from './d1-adapter.js'
import { MongoAdapter } from './mongo-adapter.js'
import { MysqlAdapter } from './mysql-adapter.js'
import { PostgresAdapter } from './postgres-adapter.js'
import { SqliteAdapter } from './sqlite-adapter.js'

const adapters: Partial<Record<DbAdapter['name'], DbAdapter>> = {}

export function isMongoClient(value: any): boolean {
  return typeof value?.db === 'function'
}

// Client methods overlap: all of these have `query`, and mariadb connections
// also have D1's `prepare` and `batch`. Only MySQL clients have `execute`.
export function isMysqlClient(value: any): boolean {
  return typeof value?.query === 'function' && typeof value?.execute === 'function' && !isMongoClient(value)
}

export function isD1Client(value: any): boolean {
  return typeof value?.prepare === 'function' && typeof value?.batch === 'function' && !isMysqlClient(value)
}

export function isPgClient(value: any): boolean {
  return typeof value?.query === 'function' && !isMongoClient(value) && !isD1Client(value) && !isMysqlClient(value)
}

export function isBetterSqlite3Client(value: any): boolean {
  return typeof value?.prepare === 'function' && typeof value?.pragma === 'function'
}

function driverOf(client?: DbClient): DbAdapter['name'] {
  if (isMongoClient(client)) return 'mongodb'
  if (isD1Client(client)) return 'd1'
  if (isMysqlClient(client)) return 'mysql'
  if (isPgClient(client)) return 'postgres'
  if (isBetterSqlite3Client(client)) return 'better-sqlite3'
  return currentDriver()
}

export function isDbClient(value: any): boolean {
  return isMongoClient(value) || isD1Client(value) || isMysqlClient(value) || isPgClient(value) || isBetterSqlite3Client(value)
}

export function getAdapter(client?: DbClient): DbAdapter {
  // A client provided by the caller decides the driver regardless of env
  const d = driverOf(client)
  if (d === 'sqlite') return (adapters.sqlite ??= new SqliteAdapter())
  if (d === 'better-sqlite3') return (adapters['better-sqlite3'] ??= new BetterSqlite3Adapter())
  if (d === 'd1') return (adapters.d1 ??= new D1Adapter())
  if (d === 'mysql') return (adapters.mysql ??= new MysqlAdapter())
  if (d === 'postgres') return (adapters.postgres ??= new PostgresAdapter())
  return (adapters.mongodb ??= new MongoAdapter())
}
