# Staff access and bills

Staff sign into either panel using their own email and the current shared PIN.
Successful PIN login registers the email; failed attempts do not create profiles.
The shared PIN is the existing Tanisha account PIN. Staff email identity is
self-declared at PIN login, not verified mailbox ownership.

Audits & Logs is available only to tanishaseal20@gmail.com and
sonmarinventure@gmail.com after email OTP verification. Codes expire in ten
minutes and are single-use. Audit access expires after 30 minutes and is cleared
on a new login or admin logout. CSV export and database maintenance paths require
the same verified access. New log entries include signed-in name/email and menu
or receipt field changes; historical entries retain their original detail.

## Email delivery

Set SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS in Vercel Production and
redeploy. SMTP_PASS must be an app password or SMTP credential supported by the
chosen email provider. Keep it out of Git. SMTP_PORT defaults to 465 (TLS).
GMAIL_USER/GMAIL_APP_PASS are supported legacy aliases. The health endpoint's
auditEmail.configured flag reports credential presence, not successful delivery.
Owners open Audits & Logs, select Send email code, and enter the received code.
When email delivery is unavailable, logs remain locked.

## Kitchen and payments

Bills show recorded payment mode. Online test payments are labelled Razorpay
(Test); legacy/manual bills without a recorded mode say Not recorded. Cash
confirmation lives inside Admin → Live Orders → Receipt → Cash received.
There is no separate settlement page or board column.

For order pings, click or tap the kitchen page once after opening it and leave
Sound ON. The application reuses that unlocked audio context and detects the
first order after an empty queue. Background tabs keep polling/streaming while
the browser permits it. Closed, sleeping, frozen or discarded pages cannot
guarantee sound; this is not a background push notification service.

## Verification

`node tests/run.cjs --payments-only` uses an isolated database, fake Razorpay,
test-only OTP previews and browser checks. SMTP is disabled in that harness;
no real email or payment is sent. Sound tests check scheduling and deduplication,
not physical speaker output or OS background power-management behavior.
