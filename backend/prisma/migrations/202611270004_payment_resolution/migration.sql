CREATE TABLE "PaymentResolution" (
  "id" TEXT PRIMARY KEY,
  "orderId" TEXT NOT NULL,
  "actorId" TEXT,
  "outcome" TEXT NOT NULL,
  "evidence" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PaymentResolution_orderId_createdAt_idx" ON "PaymentResolution"("orderId","createdAt");
ALTER TABLE "Payment" ADD COLUMN "reservationTracked" BOOLEAN NOT NULL DEFAULT false;
