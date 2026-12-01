# FreshNest V5.3.2 release handoff

## Findings

| Area | Verified in the repository |
| --- | --- |
| Administrator sign-in | The previous MFA message meant an administrator record failed the configured email or Base32 secret check. The production values and account were outside this investigation. The general login route also sent administrator sessions to the storefront. Google and email now lead through MFA and open the dashboard from the login route. |
| Cancellation | Immediate cancellation intentionally rejected initialized online orders without verified resolution. There was no customer request state. A separate request endpoint now holds fulfillment and additional checkout attempts while the existing verification and release rules apply. |
| Returns | The original API accepted a whole-order reason only. It could not represent a product, quantity, eligibility window or a return-specific refund. The existing lifecycle now supports item requests, receipt, inspection and linked refund status. |
| Refunds | A processing refund with an unknown gateway ID could be resubmitted on reconciliation. The refund flow now looks up the original receipt and separately verifies the gateway refund. Ambiguous cases remain in review. The previous return status advanced to refunded only when the entire order was refunded. Linked item returns now reflect their own processed refund. |
| Checkout | The offer rail lacked fixed rows for images and names. The sticky summary used an 18 px top offset beneath an 82 px sticky header. The updated rail reserves consistent image, title, price and button rows. The summary aligns values and stays below the header. |

## Owner configuration

| Service | Settings |
| --- | --- |
| Render frontend | Repository root, build `npm ci && npm run build`, publish `dist`, `VITE_API_URL=/api`. Keep the `/api/*` rewrite to `https://freshnest-api.onrender.com/api/*` before the `/*` rewrite to `/index.html`. |
| Render backend | Root `backend`, build `npm ci --include=dev && npm run prisma:generate`, start `npm start`. Use `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=10000`, `CORS_ORIGIN=https://fresh-nest.onrender.com`, and `AUTH_DEV_OTP=false`. Keep `TRUST_PROXY_HOPS=1` only if the owner verifies one trusted proxy hop to the backend. |
| Database and sessions | Supply the existing `DATABASE_URL` and `JWT_SECRET` through Render secrets. Preserve `JWT_EXPIRES_IN` if explicitly configured for mobile sessions. Browser sessions use HttpOnly, Secure cookies scoped to `/api` with SameSite=Lax. |
| Identity and location | Preserve `GOOGLE_CLIENT_ID`, `RESEND_API_KEY`, `RESEND_FROM` and `GEOAPIFY_API_KEY`, plus existing optional delivery, maps and geocoding settings. The Google OAuth web client should authorize the storefront origin. |
| Administrator | `ADMIN_EMAIL` must match the active administrator's canonical `loginEmail`. `ADMIN_TOTP_SECRET` must be the Base32 seed shared with the authorized owner's authenticator. Use 32–128 Base32 characters without padding or internal separators, with SHA-1, six digits and a 30-second period. |
| Razorpay | Preserve the existing `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` for the account and mode that own the unresolved records. Keep `RAZORPAY_NEW_PAYMENTS_ENABLED=false` on public production. Configure `https://freshnest-api.onrender.com/api/webhooks/razorpay` for `payment.captured`, `refund.processed` and `refund.failed` with the matching webhook secret. Verify separate Test and Live credentials and webhook subscriptions before using either account. |
| Item return policy | Set `ITEM_RETURN_WINDOW_DAYS` to the published policy window, an integer from 1 to 365. In Admin → Products, use **Allow item returns** only for products covered by the policy. The new flag defaults to false. The customer can contact support about products outside the form. |

Confirm the owner can open `/#/admin` using either email OTP or an eligible linked Google identity, then enter the authenticator's current code. If a recent code has been used, wait for the next code. Sensitive writes require MFA within 15 minutes. Sign in again when prompted.

If the owner account is missing the role, the owner should first verify the configured `ADMIN_EMAIL`, sign in once through the normal flow, then verify that the corresponding database record is active and that no unrelated administrator would be affected. The owner can run `npm run admin:promote -- <authorized-owner-email>` from the authorized backend environment. This script enforces the existing single-administrator model and revokes sessions for any demoted administrator. If another administrator exists unexpectedly, resolve ownership before invoking the script. An owner who needs to revoke existing administrator sessions can run `node scripts/revoke-admin-sessions.js` in the same environment.

## Settlement, reconciliation and returns

- Keep the existing reservation job command `node scripts/expire-reservations.js` running every five minutes (`*/5 * * * *`, UTC) from the backend root using the existing authorized scheduler. Give that job the matching database and Razorpay credentials and build it with `npm ci --include=dev && npm run prisma:generate`. Verify successful runs and review the reported deferred count. A Render cron service is an option if the owner chooses to provide a scheduler. Until scheduling is verified, an authorized operator can run the command manually.
- Use **Admin → Refunds** to submit a queued captured-payment refund or reconcile an existing attempt. A signed webhook or an independently fetched provider refund can confirm the result. For a verified failed refund, the retry action creates a separate request for review and submission. If a previous attempt is ambiguous, check its receipt in the Razorpay account and reconcile it before considering another refund.
- Use **Admin → Payment review** to resolve a cancellation with independently verified proof of a complete provider refund. This repeats the gateway order receipt, capture association and processed refund checks before releasing stock. The scheduled job runs the same checks for locally confirmed full refunds with a customer cancellation request.
- For collected COD, complete the refund through the approved manual channel and record the reference from the payment or signed receipt. **Record progress** tracks an in-progress refund. **Confirm manual refund** is for completed transfers or documented cash refunds. The app records the amount, actor and reference in the audit trail.
- For an item return, approve or reject, record pickup, then confirm receipt and inspection. Select restocking only for an eligible item when the exact sellable SKU and quantity have been physically verified. Damaged, expired, missing, wrong and poor-quality items cannot be restocked through this workflow.

## Deployment order

1. Review the uncommitted changes on `release/v5.3.2`. The authorized owner can commit and push the release branch, verify the checks in `.github/workflows/checks.yml`, and approve the merge to `main`.
2. Create a Neon backup or restore point and check the migration starting state. From the backend environment, run `npm run db:deploy` against the owner-approved production connection. This applies `202611280001_cancellation_requests` and `202611280002_item_returns`. The 15 earlier migrations are unchanged. The new columns are nullable except the returnability flag, which defaults to false. Existing orders, payments, returns and refunds retain their data.
3. Deploy the backend, verify `/api/live` and `/api/health`, then deploy the frontend with the ordered Render rewrites above. Verify browser sign-in and logout for a customer and the authorized administrator, including stale MFA on an administrative write. Verify the scheduler and webhook delivery status.
4. In an isolated staging database and Razorpay Test Mode, exercise COD cancellation, an uninitialized online cancellation, interrupted payment followed by capture, full and partial refunds, a failed refund retry, and an item return. Confirm stock and audit history after replaying a request or webhook. Keep public checkout disabled for new Razorpay payments until the owner confirms provider activation and Live Mode readiness.
5. If rollback is needed, roll back the frontend first and assess in-flight refund and cancellation work before rolling back the backend. Keep the additive columns and evidence records. Avoid reversing payment or inventory state. Pause automated fulfillment for orders with outstanding cancellation requests during an older-backend rollback.

## Android and operational limits

The repository contains no Android source or APK. Mobile Bearer sessions and the existing `POST /api/orders/:id/cancel` and reason-only `POST /api/orders/:id/returns` contracts remain available. An Android release needs UI work to call `POST /api/orders/:id/cancellation-request`, check `GET /api/orders/:id/returns/eligibility`, send item return details and display the new workflow statuses. Test the installed APK against staging before rollout. Historical Razorpay records are reconciled against the credentials for their original provider account and mode.

Production administrator configuration, a live Render proxy topology, Razorpay account readiness, payment-provider delivery and scheduler availability require owner verification. Return pickup is recorded through the existing status workflow. Carrier booking and inspection evidence uploads are outside the current integrations.

## Local verification

| Check | Result |
| --- | --- |
| Frontend automated checks | 34 passed, 0 failed |
| Backend automated checks | 16 distinct tests passed, 0 failed. The external-server integration was skipped in the main run and passed separately against a disposable server and database. |
| Commerce fixture | Passed against disposable PostgreSQL with synthetic Google, Resend and Razorpay responses. Covers administrator OTP and browser Google MFA, captured and interrupted cancellations, full and partial refunds, ambiguous refund recovery, signed webhook replay, failed refund retry, item return eligibility and manual COD refund tracking. |
| Database | Prisma Client generation passed. All 17 migrations deployed cleanly. The two new migrations also passed an upgrade test preserving pre-release synthetic order, payment, return and refund records. |
| Checkout | Chrome passed checkout card alignment, image rendering and fallback, bill-value alignment and horizontal-overflow checks at 360, 390, 768, 1024, 1366 and 1920 px using a local synthetic storefront. |
| Build and images | Vite production build with `VITE_API_URL=/api` and the 400-product image validation passed. Vite reported a chunk above 500 kB. |
| Pending | The standalone checkout-drift script needs Playwright and its sibling preview workspace. The GitHub-hosted checks, installed Android app, live Render sign-in and real Razorpay Test Mode were outside local verification. |

## Changed files

| File | Purpose |
| --- | --- |
| `backend/.env.example` | Documents the administrator email and item return window. |
| `backend/prisma/schema.prisma` | Adds cancellation intent, return eligibility and refund links. |
| `backend/prisma/migrations/202611280001_cancellation_requests/migration.sql` | Adds cancellation intent and unique cancellation refund linkage. |
| `backend/prisma/migrations/202611280002_item_returns/migration.sql` | Adds product eligibility, item quantities and unique return refund linkage. |
| `backend/scripts/qa-commerce.mjs` | Exercises administrator, cancellation, return, COD and Razorpay workflows with synthetic providers. |
| `backend/src/adminMfa.js` | Centralizes Base32 secret normalization and validation. |
| `backend/src/app.js` | Separates MFA configuration errors, accepts protected cancellation requests and validates item returns. |
| `backend/src/deliveryPrivacy.js` | Limits customer-facing refund and admin history details. |
| `backend/src/marketplace.js` | Holds seller fulfillment while cancellation is under review. |
| `backend/src/operations.js` | Queues cancellation refunds, records return decisions and inspection, and audits COD refunds. |
| `backend/src/razorpay.js` | Verifies refunds, handles ambiguous attempts, retries confirmed failures and reconciles cancellations. |
| `src/lib/store.jsx` | Maps cancellation intent and submits the appropriate order action. |
| `src/main.jsx` | Routes verified administrators to the dashboard. |
| `src/pages/Account.jsx` | Displays order payment and cancellation status and links to the selected return. |
| `src/pages/Admin.jsx` | Adds payment review and the return, refund and eligibility controls. |
| `src/pages/Checkout.jsx` | Preserves access to full offer product names. |
| `src/pages/Info.jsx` | Updates the customer return policy entry point. |
| `src/pages/Login.jsx` | Improves focus and submission handling for the six-digit MFA form. |
| `src/pages/Support.jsx` | Displays item eligibility, quantity, reason and return history. |
| `src/pages/Tracking.jsx` | Displays cancellation, payment verification and refund states. |
| `src/styles/commercial.css` | Aligns checkout cards and the responsive bill summary. |
| `RELEASE_V5.3.2.md` | Records findings, verification, deployment and rollback. |

References [Render rewrites](https://render.com/docs/redirects-rewrites), [Render scheduled jobs](https://render.com/docs/cronjobs), [Razorpay refund statuses and identifiers](https://hdfcbank-collectnow-docs.razorpay.com/api/refunds/entity/), [Razorpay idempotent refunds](https://hdfcbank-collectnow-docs.razorpay.com/api/refunds/normal-refunds-idempotent/).
