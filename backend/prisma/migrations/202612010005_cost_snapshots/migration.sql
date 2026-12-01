ALTER TABLE "OrderItem" ADD COLUMN "purchaseUnitPaise" INTEGER CHECK ("purchaseUnitPaise">=0);
CREATE TABLE "ProductCost" ("id" TEXT PRIMARY KEY,"productId" TEXT NOT NULL REFERENCES "Product"("id"),"unitPaise" INTEGER NOT NULL CHECK ("unitPaise">=0),"supplier" TEXT NOT NULL,"actorId" TEXT NOT NULL REFERENCES "User"("id"),"createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "ProductCost_productId_createdAt_idx" ON "ProductCost"("productId","createdAt");
