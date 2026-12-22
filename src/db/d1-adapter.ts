import type { InsertOneResult } from 'mongodb'
import type { D1Client, DbAdapter, DbClient, OtpDoc, ValidateStatus } from './shared.js'
import { otpCreate, otpValidateWithStatus } from './d1-functions.js'

// D1 is only reachable through a Worker binding, so there is no default client
function requireDb(client?: DbClient): D1Client {
  if (!client) throw new Error('D1Adapter requires the D1 binding: pass it as the first argument, e.g. create(env.DB, otp)')
  return client as D1Client
}

export class D1Adapter implements DbAdapter {
  readonly name = 'd1' as const

  async create(args: { client?: DbClient; otp: OtpDoc }): Promise<InsertOneResult<unknown>> {
    return await otpCreate(requireDb(args.client), args.otp)
  }

  async validateWithStatus(args: { client?: DbClient; otp: Pick<OtpDoc, 'contact' | 'otp'> }): Promise<ValidateStatus> {
    return await otpValidateWithStatus(requireDb(args.client), args.otp)
  }
}
