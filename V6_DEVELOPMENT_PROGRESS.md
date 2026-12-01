# FreshNest V6.0 development status

## Source reconciliation

- Working source: `C:\Users\ariva\Downloads\FreshNest-V6.0-Commercial`.
- Baseline: FreshNest V5.3.2 recovered source. Sampled critical files (`backend/src/app.js`, `backend/src/razorpay.js`, `backend/prisma/schema.prisma`, and `src/pages/Admin.jsx`) match `D:\FreshNest-Recovered` byte-for-byte.
- The unavailable historical `FreshNest-Release-20261128-132729` folder was not recovered or represented as inspected.
- Ported the customer Expo application, its assets, tests, and manifests from the supplied V5.3.1 audit project. Original sources were left intact.
- No Git remote push, deployment, production database access, or real payment transaction was performed.

## Implemented in this workspace

- Store operating hours, holidays, timezone, temporary closure, and active-order capacity. Checkout evaluates availability in its serializable transaction. Seller controls and API controls are wired to the website and backend.
- Warehouse and warehouse-specific inventory schema, scoped store/warehouse manager assignments, inventory movement audit rows, and transfer request/reserve/dispatch/receive/cancel APIs.
- Manager route authorization is scoped by assigned store or warehouse. Privilege changes increment session versions. Administrative writes use the fresh-MFA guard.
- Website panels for store availability, store-manager assignment, warehouse inventory and transfer operations. Customer Expo source has been restored into this workspace.
- Warehouse creation is available inside the administrator dashboard with type, contact, structured address, service PINs, map coordinates, radius, capacity, hours, timezone and fulfillment-priority fields. Admins can change activation/closure, assign managers and link stores.
- Store-manager dashboard has a multi-store selector, scoped order/inventory views and explicit missing-assignment/re-login messages. Warehouse capacity is enforced for stock changes, capacity reductions and transfer receipt.
- Fixed the write-route guard so warehouse managers can perform assigned-location writes while admin mutations still require a recent MFA claim.

## Not complete; do not release as V6.0

- Warehouse inventory is not yet a checkout fulfillment source and has not been reconciled with legacy `Inventory` or seller `StoreListing` quantities.
- Store-manager assignment and fulfillment endpoints exist, but seller/store management coverage is not yet complete.
- Wallet ledger, wallet checkout/refund integration, split tender, rewards, loyalty tiers, referral lifecycle and fraud controls remain unimplemented.
- Genuine continuous GPS refresh, Maps routing integration, mobile push delivery, email channel retries, notification preferences and center enhancements remain unimplemented or partial in V5.3.2.
- Admin/manager/delivery reporting panels and complete client-visible pages for all requested features remain incomplete. Mobile feature parity for new V6 features has not been implemented.
- Migration deploy passed against a fresh temporary PostgreSQL 18 cluster bound only to loopback, including all 20 migrations through `202611300003_warehouse_operations`. This did not reset or connect to the private configured database.
- Concurrency/inventory stress suite, full security suite, Android APK build, and device GPS verification remain outstanding.
- External provider configuration, device testing, load testing, and production operations are unverified.

## Verification log

- 2026-11-30: Confirmed the supplied C: workspace is present and sampled production-critical files match the recovered V5.3.2 source.
- 2026-11-30: Ported Expo source and store availability module/migration/tests from V5.3.1.
- 2026-11-30: Added warehouse, location-specific inventory, scoped manager associations, transfer ledger/status flow, API routes, and initial web consoles. Isolated integration test now verifies warehouse creation/persistence, manager assignment and role refresh, store linking, capacity enforcement, and cross-warehouse access denial.
- 2026-11-30: Root causes found for access reports: the warehouse console was not wired into the Admin dashboard tab list; new manager role assignments increment `sessionVersion`, so the user's old session is revoked and they must sign in again. Added the missing tab and user-facing re-login guidance. A fresh database must also receive the additive migrations before the warehouse API can persist records.
- 2026-11-30: Prisma validation passed; migrations applied to the isolated database; Prisma Client generated. Backend suite: 18 passed, 0 failed, 2 intentionally skipped database integrations; new PostgreSQL integration test passed. Website suite: 33 search/image tests plus 1 receipt test passed; website production build passed. Expo suite: 8 tests passed; Expo 54 web export passed. APK, device GPS, broader concurrency, wallet and financial integration tests remain outstanding.
- 2026-11-30: The full V6.0 acceptance criteria have not been met. Do not label this workspace production-ready or package it as a final commercial release until all mandatory features and gates are implemented and verified.

## V6.2.0 website upgrade, 1 December 2026

Development build. Source: Downloads/FreshNest-V6.1.0/FreshNest-V6.0-Commercial. No Git metadata. Mobile source retained from the V6.1.0 archive. Six additive migrations cover business records, wallet, seller review, engagement, historical costs and encrypted documents.

The manager assignments page rendered only a heading on an empty store response. It now provides a directory, empty state, account search, scoped assignments and revocation. Manager stock adjustments and store operations use assigned-store checks. Customer chrome is hidden on management routes.

Admin finance includes cash entries and reversals, date/store filters, sales cohorts, captured costs, seller commission, recorded settlement movements and CSV statements. Wallet-funded orders debit atomically and refund to the wallet. Points campaigns allocate reveal cards on delivery. Referrals register before the first order. Seller registration persists drafts, supports review, and restricts encrypted document downloads to administrators. The shopping list uses editable lines and the main cart product controls.

Verification: PostgreSQL on loopback, 26 migrations deployed. Backend 24 passed, 0 failed, 2 external staging tests skipped. Website 34 tests passed and production build succeeded. Automated API evidence includes wallet checkout retry, cancellation, stock restoration, concurrent spending, role enforcement, document access, reward reveal and reversal. Browser acceptance remains open.

Outstanding: full P&L and cash reconciliation, advanced reporting and manager controls, tier benefits and points redemption, expanded referral limits and analytics, mixed payments and promotional wallet expiry, seller settlement verification, full policy review and browser/device acceptance. No production readiness claim.

Local setup in PowerShell from the extracted FreshNest-V6.2.0 folder:
1. Run npm ci and npm --prefix backend ci.
2. Use your existing private backend configuration. On a fresh installation, copy backend/.env.example to backend/.env and configure PostgreSQL, JWT and authentication. Set SELLER_DOCUMENT_KEY_HEX to a persistent, securely backed up 64-character hexadecimal secret for document storage. Keep the mobile setup unchanged.
3. In backend, run npx prisma validate, npx prisma generate, npx prisma migrate status and npx prisma migrate deploy against your intended development database. Run npm start.
4. In another terminal in the project root, run npm run dev. Open http://localhost:5173/#/store-admin, /#/admin or /#/shopping-list. Management requires an authorized account and administrator MFA.
5. Run npm test at the root and npm --prefix backend test. For database workflow tests set DATABASE_URL and FRESHNEST_V6_QA_DATABASE_URL to the same disposable loopback database named freshnest_620_<suffix> after applying migrations. These tests create fixtures. Built web assets are under website-build.


## V6.2.1 website refinement

Source: the extracted V6.2.0 project. Dedicated wallet funding uses a separate top-up record, matches Razorpay order/payment IDs, amount and currency, checks the signed callback or webhook, and credits the ledger within the same database transaction. Pending attempts can be checked from the wallet. Funding requires WALLET_TOPUP_ENABLED=true and the existing Razorpay test credentials outside production. Use a disposable database with test keys. Configure the existing webhook secret and payment.captured subscription to test browser-closure recovery. Keep your current private environment files in your local installation. Review Razorpay approval and operating requirements before designing live funding.

The referral page supports native sharing, clipboard and platform links. Optionally set VITE_PUBLIC_SITE_URL to the public storefront origin before rebuilding. The seller wizard has a responsive progress indicator, auto-saves before document upload, provides a review step and uses the existing encrypted document store.

Install from the project root with npm ci and npm --prefix backend ci. From backend run npx prisma generate and npx prisma migrate deploy against the intended development database, then npm start. From the root run npm run dev. Use Account → FreshNest Money or Refer and Earn, and open #/seller for registration.

The website build and automated suites ran locally. The new capture test uses synthetic data. Provider checkout, browser screenshots, migration deployment for the new migration and exhaustive browser acceptance require separate verification. Top-up exceptional refund/dispute handling, distinct spend buckets and advanced seller fields remain open. CREATING attempts after an ambiguous provider failure require operator review. Production funding is disabled.


## V6.2.2 operations update

Source: Downloads/V6.2.1/FreshNest-V6.2.1. This was an extracted archive without Git metadata.

Paid wallet cancellations previously ran the shared cancellation transition immediately, restoring stock and issuing a ledger credit without review. Both customer cancellation endpoints now hold eligible paid orders for review and record the reason. An MFA-protected admin decision can reject or approve the cancellation. Wallet credits and stock restoration remain transactional after approval. Approved Razorpay cancellations use the established refund queue and provider reconciliation. Unpaid safe releases retain their existing path. Existing historical records were left intact.

Support tickets can link an order belonging to the customer. Admins can see the products, payment state and refunds and decide a pending cancellation from the ticket. Closing requires a note and is blocked while a linked request awaits review or its recorded refund is pending.

Warehouse assignment, store linking, product selection and physical stock counts use named controls. Multi-line transfer requests use the existing atomic reservation endpoint. Staff search excludes .test accounts by default. The Delivery staff admin tab can promote an existing customer without terminal commands. Role changes invalidate old sessions. Selectable maps now expose current location when permission is granted.

Migration: backend/prisma/migrations/202612020001_operations_review. Changes are additive. Verified on a fresh loopback PostgreSQL database: all 28 migrations, Prisma validation and generation, 25 backend tests passed, 2 staging tests skipped. The wallet integration test verifies balance and stock are held, customer approval is rejected, rejection clears the hold, and approval restores funds and inventory once. Website: 34 tests passed and Vite production build succeeded. Browser acceptance and release screenshots remain open.

Remaining scope includes formal staff invitations and account lifecycle, advanced manager reports, configurable automatic refund thresholds, general partial refund approval and wider support resolution actions. Review availability in Test Mode before operating the payment flows.

PowerShell startup: open the extracted folder. Run npm ci and npm --prefix backend ci. Reuse your private backend/.env in the local installation. From backend run npx prisma generate, npx prisma migrate status, and npx prisma migrate deploy against your intended development database, then npm start. In a second terminal at the root run npm run dev. Open the Admin workspace and choose Orders, Support, Warehouses or Delivery staff. Run npm test at the root and in backend for regression checks. No new environment keys are required.

## V6.2.2 Android customer preview

See V6.2.2_APP_RELEASE.md for the feature parity matrix, verification and build setup.
