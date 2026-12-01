ALTER TABLE "Order" ADD COLUMN "cancellationReview" TEXT, ADD COLUMN "cancellationReason" TEXT;
ALTER TABLE "SupportTicket" ADD COLUMN "orderId" TEXT REFERENCES "Order"("id") ON DELETE SET NULL;
