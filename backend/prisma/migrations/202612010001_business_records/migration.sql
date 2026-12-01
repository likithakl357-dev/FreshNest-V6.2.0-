CREATE TABLE "BusinessEntry" (
  "id" TEXT PRIMARY KEY, "requestKey" TEXT UNIQUE NOT NULL, "reversalOf" TEXT UNIQUE REFERENCES "BusinessEntry"("id"),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('CAPITAL','LOAN','CAPEX','EXPENSE','OTHER_INCOME')),
  "title" TEXT NOT NULL, "category" TEXT NOT NULL, "amountPaise" INTEGER NOT NULL,
  "day" DATE NOT NULL, "party" TEXT NOT NULL, "method" TEXT NOT NULL,
  "reference" TEXT, "notes" TEXT, "storeId" TEXT REFERENCES "Store"("id"),
  "warehouseId" TEXT REFERENCES "Warehouse"("id"), "actorId" TEXT NOT NULL REFERENCES "User"("id"),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("reversalOf" IS NULL AND "amountPaise">0) OR ("reversalOf" IS NOT NULL AND "amountPaise"<0))
);
CREATE INDEX "BusinessEntry_day_storeId_kind_idx" ON "BusinessEntry"("day","storeId","kind");
