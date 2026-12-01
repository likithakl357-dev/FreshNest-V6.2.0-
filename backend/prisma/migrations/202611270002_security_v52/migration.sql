ALTER TABLE "User" ADD COLUMN "adminMfaStep" INTEGER;
ALTER TABLE "Payment" ADD COLUMN "initClaimedAt" TIMESTAMP(3), ADD COLUMN "reservationExpiresAt" TIMESTAMP(3);
CREATE INDEX "Payment_provider_status_reservationExpiresAt_idx" ON "Payment"("provider","status","reservationExpiresAt");
CREATE TABLE "SecurityCounter" ("id" TEXT PRIMARY KEY,"hits" INTEGER NOT NULL,"expiresAt" TIMESTAMP(3) NOT NULL);
CREATE INDEX "SecurityCounter_expiresAt_idx" ON "SecurityCounter"("expiresAt");
CREATE TABLE "VerifiedWebhook" ("id" TEXT PRIMARY KEY,"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "VerifiedWebhook_createdAt_idx" ON "VerifiedWebhook"("createdAt");
