# Staff access and bills

The owners are tanishaseal20@gmail.com, sonmarinventure@gmail.com and sknishanali25@gmail.com.
All three have full Admin and Kitchen access, including audit logs and exports.
The account mamonix109@gmail.com has kitchen and restricted floor access.
Staff use an email address and the configured shared password. Anyone with the
password can enter an approved email. Panel sessions expire after 30 days of
inactivity. Customer ordering is public.

The server reads each salted password verifier from the staff_login_v4 entry
for the account's normalized email in cafe_settings.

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
and browser checks. The tests exercise receipt printing, status changes and
kitchen sound scheduling with local fixtures.
