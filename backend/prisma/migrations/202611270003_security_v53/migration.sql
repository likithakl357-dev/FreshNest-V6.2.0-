ALTER TABLE "Payment" ADD COLUMN "reconciliationAt" TIMESTAMP(3);
ALTER TABLE "VerifiedWebhook" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'COMPLETED', ADD COLUMN "kind" TEXT,
  ADD COLUMN "entityId" TEXT, ADD COLUMN "gatewayOrderId" TEXT, ADD COLUMN "refundReceipt" TEXT, ADD COLUMN "retryAt" TIMESTAMP(3);
CREATE INDEX "VerifiedWebhook_state_retryAt_idx" ON "VerifiedWebhook"("state","retryAt");
