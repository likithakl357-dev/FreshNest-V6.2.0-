CREATE TABLE "WalletTopUp" (
 "id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"("id"), "requestKey" TEXT NOT NULL,
 "amountPaise" INTEGER NOT NULL CHECK ("amountPaise" BETWEEN 1000 AND 500000),
 "status" TEXT NOT NULL DEFAULT 'CREATING', "gatewayOrderId" TEXT UNIQUE, "paymentId" TEXT UNIQUE,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "creditedAt" TIMESTAMP(3),
 UNIQUE ("userId","requestKey")
);
CREATE INDEX "WalletTopUp_userId_createdAt_idx" ON "WalletTopUp" ("userId","createdAt");
