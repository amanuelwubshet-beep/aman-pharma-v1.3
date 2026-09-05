# Aman Pharma v1.3 — Work Notes

## Task (from user)
"Remove the pay wall. Let customers order without payment. The order comes to admin, then the admin tells the account number the money should go through, and it allows for credits."

### Clarifications given by user
- Customers order WITHOUT the pay wall (no online payment gateway at checkout).
- Admin + Control panel can flag an order as **paid** or **credit**.
- Account number is a **per-order account message** (admin types it when approving; stored on the order; shown/notified to customer).

## Decisions made
- No online Telebirr/CBE Birr payment at checkout. Customer just places the order.
- Order arrives in admin as `pending`.
- Admin approves an order while entering the **account number** + **instructions** → order becomes `approved`, stock reserved, customer sent an SMS with the payment account details.
- Orders can be flagged `paid` or `credit` (credit = pay later; simple flag, no balance tracking).
- Added a customer-facing "Track Order" lookup by order ref so they can see status + account details.

---

## STATUS (saved 2026-09-05)

### LATEST — Orders are auto-accepted; admin only marks paid/credit (2026-09-05)
- New orders are **accepted automatically** — no admin approval step. `orders.js` POST now inserts with status `approved`, reserves stock immediately, and fires the admin + customer SMS.
- Removed the approve-with-account-number flow:
  - `POST /api/orders/:id/account` endpoint deleted.
  - "Approve Order" dialog removed from `admin.html` and `control.html` (dead CSS removed, `.btn-approve` kept for user/telegram approval).
  - Orders table now always shows **Mark Paid** and **Mark Credit** buttons.
- `sendOrderConfirmation` SMS text updated (no longer says "once your order is confirmed").
- `store.html` confirmation text updated: "Your order is accepted, and we will contact you with the payment details."
- Verified end-to-end: order → status `approved`, stock reserved (200→199), paid/credit updates work, test order cleaned up, stock restored to 200.

### DONE — Backend
- `backend/db.js`
  - Orders table now includes `account_number TEXT DEFAULT ''` and `account_message TEXT DEFAULT ''`
  - Migration added (ALTER TABLE ... ADD COLUMN) for existing DBs
  - `payment_method` default changed to `'offline'`
- `backend/init-db.js`
  - Fresh-DB schema updated with the same columns
- `backend/services/sms.js`
  - Added `sendOrderConfirmation(order)` — sent to customer when order placed
  - Added `sendAccountDetails(order)` — sent to customer with account number/instructions on approval
  - Export list updated
- `backend/routes/orders.js`
  - GET `/` now includes `account_number`, `account_message` in parsed order objects
  - POST `/` now defaults payment_method to `'offline'`, and server-side fires admin SMS (`notifyNewOrder`) + customer SMS (`sendOrderConfirmation`) — fire & forget
  - `VALID_STATUSES` now includes `'credit'` (`pending, approved, rejected, paid, credit, shipped, delivered, cancelled`)
  - Stock reservation refactored into `reserveStock(db, orderId)`
  - NEW `POST /api/orders/:id/account` (admin) — sets status `approved`, saves `account_number` + `account_message`, reserves stock, sends account SMS to customer
  - NEW `GET /api/orders/track/:ref` (public) — returns order status + account info for customer order tracking

### DONE — Frontend
- `store.html`
  - Pay wall removed: the "Pay with Telebirr/CBE" payment steps are gone. Checkout is now Review → Place Order → confirmation.
  - Checkout collects Full Name, Phone, and an optional Delivery Address / Note.
  - Added a "Track Order" button in the navbar that opens a modal; customer enters their order ref to see status + payment account details once approved.
  - Removed JS pay flow: `initiatePayment`, `pollPaymentStatus`, `finalizePayment`, `selectPaymentMethod`, `paymentEndpoint`, `paymentMethodLabel`, `showStep`.
- `admin.html` — orders tab:
  - Approve opens a dialog for Account Number + Instructions → `POST /orders/:id/account` (reserves stock + sends account SMS).
  - Added "Mark Paid" and "Mark Credit" buttons (PUT `/orders/:id/status`).
  - Order table shows the account number/message and the customer note; added status styles for `paid`/`credit`/`shipped`/`delivered`/`cancelled`.
- `control.html` — orders tab:
  - Same approve dialog, Mark Paid / Mark Credit, and account info display. Delete stays disabled.

### DONE — Extra backend fixes
- Fixed a column-mapping bug in `orders.js`: the GET `/` and `POST /:id/account` handlers used `SELECT *` whose physical column order didn't match the hardcoded `cols` array on DBs that ran the `ALTER TABLE` migration (account columns appended after `created_at`). Changed to explicit column lists.
- Added a `customer_note` column (schema + migration) so the store's optional delivery note is actually stored and surfaced in admin/control and the track endpoint.

### Notes / gotchas
- API auth: `apiFetch()` in admin/control auto-sends the `x-admin-token` (shared admin session from either login). Control token works for the new endpoints.
- `notifications.js` routes still use `adminRequired`, so customer-side SMS goes through the new server-side calls in `orders.js` (not via those routes).
- **SMS/WhatsApp provider** (user chose WhatsApp Cloud API): `backend/services/sms.js` supports `SMS_PROVIDER=mock` (default), `africastalking`, or `whatsapp`.
  - WhatsApp needs `WHATSAPP_TOKEN` (Meta Graph API access token) + `WHATSAPP_PHONE_ID` (business phone number ID). Admin notify phone = `SMS_NOTIFY_PHONE` (default +251911309608).
  - IMPORTANT: WhatsApp Cloud API only lets you send free-form text inside a 24-hour customer service window; the first message to a brand-new customer must use an **approved template**. Texts sent to a recipient who never messaged the business will fail (error 131026). A template-based fallback may be needed.
  - For local dev, put credentials in `backend/.env`. For the live Render site, they must be added as environment variables in the Render service dashboard (the local `.env` is gitignored and not deployed).
- New columns already exist via migration in `db.js`/`init-db.js` (done) — no manual DB edit needed.

## Files touched this session
- store.html
- admin.html
- control.html
- backend/db.js
- backend/init-db.js
- backend/services/sms.js
- backend/routes/orders.js