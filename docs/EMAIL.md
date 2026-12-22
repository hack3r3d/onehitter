# Mailers and templates

OneHitter sends through AWS SES unless you pass a `mailer`. With any mailer, set these:

```env
OTP_MESSAGE_FROM=noreply@example.com
OTP_MESSAGE_SUBJECT=Your verification code
OTP_URL=https://example.com/verify
OTP_EXPIRY=1800
```

## Using your own mailer

`mailer` is either a function or a Nodemailer transport.

A function receives `{ from, to, subject, text, html }`. `html` is only present if you configured it. Throw or reject if sending fails, so that `one.send()` fails too.

### Resend
The Resend SDK returns errors instead of throwing them, so check for one:
```js
const { Resend } = require('resend')
const resend = new Resend(process.env.RESEND_API_KEY)

const one = new OneHitter({
  mailer: async (message) => {
    const { error } = await resend.emails.send(message)
    if (error) throw new Error(error.message)
  },
})
```

### Postmark
```js
const { ServerClient } = require('postmark')
const postmark = new ServerClient(process.env.POSTMARK_SERVER_TOKEN)

const one = new OneHitter({
  mailer: ({ from, to, subject, text, html }) =>
    postmark.sendEmail({ From: from, To: to, Subject: subject, TextBody: text, HtmlBody: html }),
})
```

### SendGrid
```js
const sgMail = require('@sendgrid/mail')
sgMail.setApiKey(process.env.SENDGRID_API_KEY)

const one = new OneHitter({ mailer: (message) => sgMail.send(message) })
```

### SMTP
Works with your own mail server and with any provider that offers SMTP:
```js
const nodemailer = require('nodemailer')

const one = new OneHitter({
  mailer: nodemailer.createTransport({
    host: 'smtp.example.com',
    port: 465,
    secure: true,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  }),
})
```

### In tests
Collect messages instead of sending them:
```js
const sent = []
const one = new OneHitter({ mailer: (message) => { sent.push(message) } })
```

## AWS SES (default)
- Verify a sender address (or domain) in SES
- If your SES account is in the sandbox, verify recipients or request production access
- Provide AWS credentials via the default provider chain (env vars or profile)

Set the region, which defaults to `us-east-1`:
```env
OTP_SES_REGION=us-east-1
```

### Authenticating to AWS
Use either environment variables or an AWS CLI profile (SSO or access keys). See AWS docs for details. The SDK picks credentials automatically.

Required IAM permissions (minimum):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["ses:SendEmail", "ses:SendRawEmail"], "Resource": "*" }
  ]
}
```

## Customizing the message
You can customize subject/body/from or supply HTML via the `message` option when constructing `OneHitter`.

Examples:
```js
const one = new OneHitter({
  message: {
    from: 'MyApp <noreply@myapp.com>',
    subject: ({ minutesText }) => `Your code (${minutesText})`,
    text: ({ otp, url, minutesText }) => `Code: ${otp}\nUse within ${minutesText} at ${url}`,
  },
})
```

Or template function:
```js
const one = new OneHitter({
  message: ({ otp, url }) => ({ subject: 'Your login code', text: `Code: ${otp} for ${url}` }),
})
```

Context passed to functions:
- `to`, `otp`, `url`, `expirySeconds`, `minutesText`

If you omit fields, defaults are taken from env (subject/from) and a default text body.
