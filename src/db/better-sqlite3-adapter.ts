import type { InsertOneResult } from 'mongodb'
import type { BetterSqlite3Client, DbAdapter, DbClient, OtpDoc, ValidateStatus } from './shared.js'
import { otpCreate, otpValidateWithStatus } from './better-sqlite3-functions.js'

// Only selected when the caller passes a better-sqlite3 Database, so `client` is always set
export class BetterSqlite3Adapter implements DbAdapter {
  readonly name = 'better-sqlite3' as const

  async create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>> {
    return await otpCreate(args.client as BetterSqlite3Client, args.otp)
  }

  async validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus> {
    return await otpValidateWithStatus(args.client as BetterSqlite3Client, args.otp)
  }
}
