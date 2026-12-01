ALTER TYPE "PaymentMethod" ADD VALUE 'FRESHNEST_MONEY';
CREATE TABLE "WalletAccount" ("userId" TEXT PRIMARY KEY REFERENCES "User"("id"), "balancePaise" BIGINT NOT NULL DEFAULT 0 CHECK ("balancePaise">=0));
CREATE TABLE "WalletEntry" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "WalletAccount"("userId"), "reference" TEXT NOT NULL UNIQUE, "deltaPaise" BIGINT NOT NULL CHECK ("deltaPaise"<>0), "kind" TEXT NOT NULL, "reason" TEXT NOT NULL, "actorId" TEXT REFERENCES "User"("id"), "orderId" TEXT REFERENCES "Order"("id"), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX "WalletEntry_userId_createdAt_idx" ON "WalletEntry"("userId","createdAt");
