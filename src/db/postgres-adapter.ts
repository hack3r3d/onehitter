import type { InsertOneResult } from 'mongodb'
import type { DbAdapter, DbClient, OtpDoc, PgClient, ValidateStatus } from './shared.js'
import { getPool, otpCreate, otpValidateWithStatus } from './postgres-functions.js'

export class PostgresAdapter implements DbAdapter {
  readonly name = 'postgres' as const

  async create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>> {
    return await otpCreate((args.client as PgClient | undefined) ?? (await getPool()), args.otp)
  }

  async validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus> {
    return await otpValidateWithStatus((args.client as PgClient | undefined) ?? (await getPool()), args.otp)
  }
}
