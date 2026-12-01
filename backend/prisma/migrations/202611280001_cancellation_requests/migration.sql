ALTER TABLE "Order" ADD COLUMN "cancellationRequestedAt" TIMESTAMP(3);
ALTER TABLE "Refund" ADD COLUMN "cancellationOrderId" TEXT;
CREATE UNIQUE INDEX "Refund_cancellationOrderId_key" ON "Refund"("cancellationOrderId");
