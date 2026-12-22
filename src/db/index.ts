import type { DbAdapter, DbClient } from './shared.js'
import { currentDriver } from './shared.js'
import { D1Adapter } from './d1-adapter.js'
import { MongoAdapter } from './mongo-adapter.js'
import { PostgresAdapter } from './postgres-adapter.js'
import { SqliteAdapter } from './sqlite-adapter.js'

const adapters: Partial<Record<DbAdapter['name'], DbAdapter>> = {}

export function isMongoClient(value: any): boolean {
  return typeof value?.db === 'function'
}

// `batch` sets D1 apart from other SQLite clients that also have `prepare`
export function isD1Client(value: any): boolean {
  return typeof value?.prepare === 'function' && typeof value?.batch === 'function'
}

// D1 bindings have a `query` method too, so they must be ruled out
export function isPgClient(value: any): boolean {
  return typeof value?.query === 'function' && !isMongoClient(value) && !isD1Client(value)
}

export function getAdapter(client?: DbClient): DbAdapter {
  // A client provided by the caller decides the driver regardless of env
  const d = isMongoClient(client) ? 'mongodb' : isPgClient(client) ? 'postgres' : isD1Client(client) ? 'd1' : currentDriver()
  if (d === 'sqlite') return (adapters.sqlite ??= new SqliteAdapter())
  if (d === 'd1') return (adapters.d1 ??= new D1Adapter())
  if (d === 'postgres') return (adapters.postgres ??= new PostgresAdapter())
  return (adapters.mongodb ??= new MongoAdapter())
}
