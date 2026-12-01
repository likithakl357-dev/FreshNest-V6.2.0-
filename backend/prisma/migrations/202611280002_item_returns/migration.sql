ALTER TABLE "Product" ADD COLUMN "returnable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ReturnRequest" ADD COLUMN "orderItemId" TEXT,
  ADD COLUMN "quantity" INTEGER,
  ADD COLUMN "comments" TEXT;
ALTER TABLE "ReturnRequest" ADD CONSTRAINT "ReturnRequest_item_quantity_check"
  CHECK (("orderItemId" IS NULL AND "quantity" IS NULL) OR
         ("orderItemId" IS NOT NULL AND "quantity" IS NOT NULL AND "quantity" > 0));
ALTER TABLE "Refund" ADD COLUMN "returnRequestId" TEXT;
CREATE UNIQUE INDEX "Refund_returnRequestId_key" ON "Refund"("returnRequestId");
