import type { MongoClient, InsertOneResult } from 'mongodb'
import type { DbAdapter, DbClient, OtpDoc, ValidateStatus } from './shared.js'
import { otpCreate, otpValidateWithStatus } from './mongodb-functions.js'

export class MongoAdapter implements DbAdapter {
  readonly name = 'mongodb' as const

  async create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>> {
    if (!args.client) throw new Error('MongoAdapter.create requires a MongoClient')
    return await otpCreate(args.client as MongoClient, args.otp)
  }

  async validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus> {
    if (!args.client) throw new Error('MongoAdapter.validateWithStatus requires a MongoClient')
    return await otpValidateWithStatus(args.client as MongoClient, args.otp)
  }
}