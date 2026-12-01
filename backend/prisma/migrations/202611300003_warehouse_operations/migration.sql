ALTER TABLE "Warehouse"
  ADD COLUMN "temporarilyClosed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "type" TEXT NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN "description" TEXT,
  ADD COLUMN "contactName" TEXT,
  ADD COLUMN "contactPhone" TEXT,
  ADD COLUMN "email" TEXT,
  ADD COLUMN "city" TEXT,
  ADD COLUMN "state" TEXT,
  ADD COLUMN "pin" TEXT,
  ADD COLUMN "latitude" DOUBLE PRECISION,
  ADD COLUMN "longitude" DOUBLE PRECISION,
  ADD COLUMN "radiusKm" DOUBLE PRECISION,
  ADD COLUMN "maxCapacity" INTEGER,
  ADD COLUMN "operatingHours" JSONB,
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_type_check" CHECK ("type" IN ('CENTRAL','REGIONAL','LOCAL','DARK_STORE','DISTRIBUTION_CENTER')),
  ADD CONSTRAINT "Warehouse_coordinates_check" CHECK (("latitude" IS NULL AND "longitude" IS NULL) OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)),
  ADD CONSTRAINT "Warehouse_radius_check" CHECK ("radiusKm" IS NULL OR "radiusKm" > 0),
  ADD CONSTRAINT "Warehouse_capacity_check" CHECK ("maxCapacity" IS NULL OR "maxCapacity" > 0),
  ADD CONSTRAINT "Warehouse_priority_check" CHECK ("priority" >= 0);

CREATE TABLE "StoreWarehouse" (
  "storeId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "primary" BOOLEAN NOT NULL DEFAULT false,
  "priority" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "StoreWarehouse_pkey" PRIMARY KEY ("storeId", "warehouseId"),
  CONSTRAINT "StoreWarehouse_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StoreWarehouse_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "StoreWarehouse_priority_check" CHECK ("priority" >= 0)
);
CREATE INDEX "StoreWarehouse_warehouseId_idx" ON "StoreWarehouse"("warehouseId");
