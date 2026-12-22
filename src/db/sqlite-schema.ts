// Shared by the SQLite and Cloudflare D1 adapters
export const SQLITE_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS otp (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contactId TEXT NOT NULL,
  otpHash TEXT NOT NULL,
  createdAt INTEGER NOT NULL
)`,
  'CREATE INDEX IF NOT EXISTS idx_otp_contact_hash ON otp(contactId, otpHash)',
  'CREATE INDEX IF NOT EXISTS idx_otp_createdAt ON otp(createdAt)',
]
