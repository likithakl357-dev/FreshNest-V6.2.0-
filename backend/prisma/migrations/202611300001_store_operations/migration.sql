ALTER TABLE "Store"
  ADD COLUMN "operatingHours" JSONB,
  ADD COLUMN "holidays" TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN "temporarilyClosed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "maxActiveOrders" INTEGER;

ALTER TABLE "Store"
  ADD CONSTRAINT "Store_maxActiveOrders_check"
  CHECK ("maxActiveOrders" IS NULL OR "maxActiveOrders" > 0);
