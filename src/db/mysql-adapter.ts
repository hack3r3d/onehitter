import type { InsertOneResult } from 'mongodb'
import type { DbAdapter, DbClient, MysqlClient, OtpDoc, ValidateStatus } from './shared.js'
import { getPool, otpCreate, otpValidateWithStatus } from './mysql-functions.js'

export class MysqlAdapter implements DbAdapter {
  readonly name = 'mysql' as const

  async create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>> {
    return await otpCreate((args.client as MysqlClient | undefined) ?? (await getPool()), args.otp)
  }

  async validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus> {
    return await otpValidateWithStatus((args.client as MysqlClient | undefined) ?? (await getPool()), args.otp)
  }
}
