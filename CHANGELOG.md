# CHANGE LOG
## 3.3.0
New
[x] Added better-sqlite3 storage: pass a better-sqlite3 Database. See docs/DB.md

Fixes
[x] With OTP_DB_DRIVER=sqlite, failing to open the database or create its table now rejects create and validate instead of crashing the process

## 3.2.0
New
[x] Added the mailer option: send through Resend, Postmark, SendGrid, SMTP or anything else instead of AWS SES. See docs/EMAIL.md
[x] Added MySQL and MariaDB storage: pass a mysql2 or mariadb client, or set OTP_DB_DRIVER=mysql. See docs/DB.md

## 3.1.0
New
[x] Added PostgreSQL storage: pass a pg Pool or Client, or set OTP_DB_DRIVER=postgres. See docs/DB.md
[x] Added Cloudflare D1 storage: pass the D1 binding from a Worker. See docs/DB.md
[x] Sending email works from Cloudflare Workers

Behavior change
[x] Codes now expire after 30 minutes when OTP_EXPIRY is unset, 0 or invalid. MongoDB and SQLite codes previously never expired at validation in that case

## 3.0.0
Breaking changes
[x] Dropped Node 18. Requires Node 20.19+, 22.12+ or 24
[x] Upgraded nodemailer to version 10. If you pass your own transporter, check the nodemailer 8, 9 and 10 release notes
[x] ESM and CommonJS entry points now ship separate type definitions
[x] OtpAuthService no longer logs the user ID on each attempt. Use the auth:success and auth:failure events instead

Fixes
[x] Fixed ESM build: creating and validating OTPs and sending email failed with "require is not defined" under native Node ESM
[x] Fixed types for ESM TypeScript projects, where `new OneHitter()` was a type error

Security
[x] Raised minimum mongodb (7.10.1), nodemailer (10.6.7) and AWS SDK versions to resolve all known advisories in production dependencies

Other
[x] sqlite3 version 6 is now supported alongside version 5
[x] Tests no longer use a remote MongoDB or send real email unless explicitly enabled

## 2.0.14
[x] Message subject, text, html and template functions can now be async

## 2.0.13
[x] Fixed ESM build: added explicit .js extensions to all relative imports to support ES module resolution

## 2.0.12
[x] Upgraded nodemailer to version 7

## 2.0.11
[x] Added EventEmitters for success|failed logins

## 2.0.10
[x] Upgraded MongoDB client to version 7.

## 2.0.9
[x] Fixed issue requiring sqlite package when using MongoDB.