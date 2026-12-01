-- CreateEnum
CREATE TYPE "ActivationMode" AS ENUM ('SELF_SERVICE', 'ADMIN_ASSISTED');

-- CreateEnum
CREATE TYPE "InventorySlotStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'CLAIMED', 'EXPIRED', 'DISABLED', 'REPLACED');

-- CreateEnum
CREATE TYPE "ClaimTokenStatus" AS ENUM ('ACTIVE', 'CLAIMED', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "StockReservationStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ClaimTransactionStatus" AS ENUM ('COMPLETED', 'PENDING_ACTIVATION', 'FAILED', 'REPLACED');

-- CreateEnum
CREATE TYPE "ActivationRequestStatus" AS ENUM ('PENDING_ACTIVATION', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WarrantyRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REPLACED');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('ADMIN_WEB', 'ADMIN_TELEGRAM', 'CUSTOMER', 'SYSTEM');

-- CreateTable
CREATE TABLE "AdminRole" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(300),
    "permissions" TEXT[],
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AdminRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminUser" (
    "id" UUID NOT NULL,
    "email" VARCHAR(160) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "roleId" UUID NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "totpSecretEncrypted" TEXT,
    "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(6),
    "lastLoginAt" TIMESTAMPTZ(6),
    "lastLoginIp" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "AdminUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminSession" (
    "id" UUID NOT NULL,
    "adminUserId" UUID NOT NULL,
    "sessionTokenHash" VARCHAR(64) NOT NULL,
    "csrfToken" VARCHAR(64) NOT NULL,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(400),
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "revokedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "activationMode" "ActivationMode" NOT NULL DEFAULT 'ADMIN_ASSISTED',
    "activationInstructions" TEXT NOT NULL,
    "warrantyDays" INTEGER NOT NULL DEFAULT 30,
    "maxSlotsPerToken" INTEGER NOT NULL DEFAULT 1,
    "lowStockThreshold" INTEGER NOT NULL DEFAULT 5,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryBatch" (
    "id" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "sourceReference" VARCHAR(160) NOT NULL,
    "importFormat" VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
    "totalSlots" INTEGER NOT NULL DEFAULT 0,
    "internalNotes" TEXT NOT NULL DEFAULT '',
    "createdByAdminId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventorySlot" (
    "id" UUID NOT NULL,
    "slotCode" VARCHAR(64) NOT NULL,
    "productId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "sourceReference" VARCHAR(160) NOT NULL,
    "entitlementFingerprint" VARCHAR(64) NOT NULL,
    "fulfillmentPayloadEncrypted" TEXT NOT NULL,
    "status" "InventorySlotStatus" NOT NULL DEFAULT 'AVAILABLE',
    "expiresAt" TIMESTAMPTZ(6),
    "internalNotes" TEXT NOT NULL DEFAULT '',
    "claimedAt" TIMESTAMPTZ(6),
    "disabledReason" VARCHAR(300),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "InventorySlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimToken" (
    "id" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "tokenPrefix" VARCHAR(24) NOT NULL,
    "productId" UUID NOT NULL,
    "slotCount" INTEGER NOT NULL DEFAULT 1,
    "status" "ClaimTokenStatus" NOT NULL DEFAULT 'ACTIVE',
    "customerReference" VARCHAR(160) NOT NULL DEFAULT '',
    "verifiedPaymentRef" VARCHAR(160) NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdByAdminId" UUID,
    "revokedByAdminId" UUID,
    "revokedAt" TIMESTAMPTZ(6),
    "revokedReason" VARCHAR(300),
    "replacedByTokenId" UUID,
    "claimedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ClaimToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StockReservation" (
    "id" UUID NOT NULL,
    "claimTokenId" UUID NOT NULL,
    "inventorySlotId" UUID NOT NULL,
    "status" "StockReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reservedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "releasedAt" TIMESTAMPTZ(6),
    "releaseReason" VARCHAR(300),

    CONSTRAINT "StockReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimTransaction" (
    "id" UUID NOT NULL,
    "claimReference" VARCHAR(48) NOT NULL,
    "claimTokenId" UUID NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "status" "ClaimTransactionStatus" NOT NULL DEFAULT 'COMPLETED',
    "customerEmail" VARCHAR(160),
    "customerNote" VARCHAR(300) NOT NULL DEFAULT '',
    "customerIpHash" VARCHAR(64),
    "userAgent" VARCHAR(400),
    "claimedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "warrantyExpiresAt" TIMESTAMPTZ(6),
    "replacementCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ClaimTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClaimTransactionSlot" (
    "id" UUID NOT NULL,
    "claimTransactionId" UUID NOT NULL,
    "inventorySlotId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClaimTransactionSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivationRequest" (
    "id" UUID NOT NULL,
    "claimTransactionId" UUID NOT NULL,
    "status" "ActivationRequestStatus" NOT NULL DEFAULT 'PENDING_ACTIVATION',
    "customerEmail" VARCHAR(160),
    "handledByAdminId" UUID,
    "activationProof" TEXT,
    "externalReference" VARCHAR(255),
    "completedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ActivationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WarrantyRequest" (
    "id" UUID NOT NULL,
    "claimTransactionId" UUID NOT NULL,
    "issueCategory" VARCHAR(64) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "WarrantyRequestStatus" NOT NULL DEFAULT 'PENDING',
    "localAccessRevoked" BOOLEAN NOT NULL DEFAULT false,
    "externalProviderRevoked" BOOLEAN NOT NULL DEFAULT false,
    "externalProviderNote" TEXT NOT NULL DEFAULT '',
    "handledByAdminId" UUID,
    "resolvedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "WarrantyRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReplacementHistory" (
    "id" UUID NOT NULL,
    "warrantyRequestId" UUID NOT NULL,
    "originalClaimId" UUID NOT NULL,
    "replacementTokenId" UUID NOT NULL,
    "issuedByAdminId" UUID,
    "reason" TEXT NOT NULL,
    "localSlotRevoked" BOOLEAN NOT NULL DEFAULT true,
    "externalProviderRevoked" BOOLEAN NOT NULL DEFAULT false,
    "externalProviderNote" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReplacementHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramAdmin" (
    "id" UUID NOT NULL,
    "telegramUserId" BIGINT NOT NULL,
    "adminUserId" UUID NOT NULL,
    "displayLabel" VARCHAR(100) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastActivityAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "TelegramAdmin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramProcessedUpdate" (
    "updateId" BIGINT NOT NULL,
    "processedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramProcessedUpdate_pkey" PRIMARY KEY ("updateId")
);

-- CreateTable
CREATE TABLE "NotificationOutbox" (
    "id" UUID NOT NULL,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "eventType" VARCHAR(64) NOT NULL,
    "channel" VARCHAR(32) NOT NULL DEFAULT 'TELEGRAM',
    "targetChatId" VARCHAR(64),
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "sentAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "NotificationOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorId" UUID,
    "actorLabel" VARCHAR(160) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "entityType" VARCHAR(64) NOT NULL,
    "entityId" VARCHAR(100),
    "ipAddress" VARCHAR(64),
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" VARCHAR(100) NOT NULL,
    "value" TEXT NOT NULL,
    "description" VARCHAR(300) NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "RateLimitEntry" (
    "key" VARCHAR(160) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "windowStart" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "RateLimitEntry_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminRole_code_key" ON "AdminRole"("code");

-- CreateIndex
CREATE INDEX "AdminRole_code_idx" ON "AdminRole"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AdminUser_email_key" ON "AdminUser"("email");

-- CreateIndex
CREATE INDEX "AdminUser_email_idx" ON "AdminUser"("email");

-- CreateIndex
CREATE INDEX "AdminUser_roleId_idx" ON "AdminUser"("roleId");

-- CreateIndex
CREATE INDEX "AdminUser_isActive_idx" ON "AdminUser"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "AdminSession_sessionTokenHash_key" ON "AdminSession"("sessionTokenHash");

-- CreateIndex
CREATE INDEX "AdminSession_adminUserId_idx" ON "AdminSession"("adminUserId");

-- CreateIndex
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Product_code_key" ON "Product"("code");

-- CreateIndex
CREATE INDEX "Product_isActive_idx" ON "Product"("isActive");

-- CreateIndex
CREATE INDEX "InventoryBatch_productId_idx" ON "InventoryBatch"("productId");

-- CreateIndex
CREATE INDEX "InventoryBatch_createdAt_idx" ON "InventoryBatch"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InventorySlot_slotCode_key" ON "InventorySlot"("slotCode");

-- CreateIndex
CREATE UNIQUE INDEX "InventorySlot_entitlementFingerprint_key" ON "InventorySlot"("entitlementFingerprint");

-- CreateIndex
CREATE INDEX "InventorySlot_productId_status_expiresAt_createdAt_idx" ON "InventorySlot"("productId", "status", "expiresAt", "createdAt");

-- CreateIndex
CREATE INDEX "InventorySlot_status_idx" ON "InventorySlot"("status");

-- CreateIndex
CREATE INDEX "InventorySlot_batchId_idx" ON "InventorySlot"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimToken_tokenHash_key" ON "ClaimToken"("tokenHash");

-- CreateIndex
CREATE INDEX "ClaimToken_status_expiresAt_idx" ON "ClaimToken"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ClaimToken_productId_idx" ON "ClaimToken"("productId");

-- CreateIndex
CREATE INDEX "ClaimToken_tokenPrefix_idx" ON "ClaimToken"("tokenPrefix");

-- CreateIndex
CREATE INDEX "ClaimToken_verifiedPaymentRef_idx" ON "ClaimToken"("verifiedPaymentRef");

-- CreateIndex
CREATE INDEX "ClaimToken_customerReference_idx" ON "ClaimToken"("customerReference");

-- CreateIndex
CREATE INDEX "StockReservation_status_expiresAt_idx" ON "StockReservation"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "StockReservation_inventorySlotId_status_idx" ON "StockReservation"("inventorySlotId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StockReservation_claimTokenId_inventorySlotId_key" ON "StockReservation"("claimTokenId", "inventorySlotId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimTransaction_claimReference_key" ON "ClaimTransaction"("claimReference");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimTransaction_claimTokenId_key" ON "ClaimTransaction"("claimTokenId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimTransaction_idempotencyKey_key" ON "ClaimTransaction"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ClaimTransaction_status_idx" ON "ClaimTransaction"("status");

-- CreateIndex
CREATE INDEX "ClaimTransaction_claimedAt_idx" ON "ClaimTransaction"("claimedAt");

-- CreateIndex
CREATE INDEX "ClaimTransactionSlot_inventorySlotId_idx" ON "ClaimTransactionSlot"("inventorySlotId");

-- CreateIndex
CREATE UNIQUE INDEX "ClaimTransactionSlot_claimTransactionId_inventorySlotId_key" ON "ClaimTransactionSlot"("claimTransactionId", "inventorySlotId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivationRequest_claimTransactionId_key" ON "ActivationRequest"("claimTransactionId");

-- CreateIndex
CREATE INDEX "ActivationRequest_status_idx" ON "ActivationRequest"("status");

-- CreateIndex
CREATE INDEX "ActivationRequest_createdAt_idx" ON "ActivationRequest"("createdAt");

-- CreateIndex
CREATE INDEX "WarrantyRequest_claimTransactionId_idx" ON "WarrantyRequest"("claimTransactionId");

-- CreateIndex
CREATE INDEX "WarrantyRequest_status_idx" ON "WarrantyRequest"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ReplacementHistory_warrantyRequestId_key" ON "ReplacementHistory"("warrantyRequestId");

-- CreateIndex
CREATE INDEX "ReplacementHistory_originalClaimId_idx" ON "ReplacementHistory"("originalClaimId");

-- CreateIndex
CREATE INDEX "ReplacementHistory_createdAt_idx" ON "ReplacementHistory"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramAdmin_telegramUserId_key" ON "TelegramAdmin"("telegramUserId");

-- CreateIndex
CREATE INDEX "TelegramAdmin_isActive_idx" ON "TelegramAdmin"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationOutbox_dedupeKey_key" ON "NotificationOutbox"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationOutbox_status_nextAttemptAt_idx" ON "NotificationOutbox"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "NotificationOutbox_eventType_idx" ON "NotificationOutbox"("eventType");

-- CreateIndex
CREATE INDEX "NotificationOutbox_createdAt_idx" ON "NotificationOutbox"("createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_action_idx" ON "AuditLog"("action");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditLog_actorId_idx" ON "AuditLog"("actorId");

-- CreateIndex
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");

-- CreateIndex
CREATE INDEX "RateLimitEntry_expiresAt_idx" ON "RateLimitEntry"("expiresAt");

-- AddForeignKey
ALTER TABLE "AdminUser" ADD CONSTRAINT "AdminUser_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AdminRole"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBatch" ADD CONSTRAINT "InventoryBatch_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBatch" ADD CONSTRAINT "InventoryBatch_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySlot" ADD CONSTRAINT "InventorySlot_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventorySlot" ADD CONSTRAINT "InventorySlot_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "InventoryBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimToken" ADD CONSTRAINT "ClaimToken_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimToken" ADD CONSTRAINT "ClaimToken_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimToken" ADD CONSTRAINT "ClaimToken_revokedByAdminId_fkey" FOREIGN KEY ("revokedByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_claimTokenId_fkey" FOREIGN KEY ("claimTokenId") REFERENCES "ClaimToken"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_inventorySlotId_fkey" FOREIGN KEY ("inventorySlotId") REFERENCES "InventorySlot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimTransaction" ADD CONSTRAINT "ClaimTransaction_claimTokenId_fkey" FOREIGN KEY ("claimTokenId") REFERENCES "ClaimToken"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimTransactionSlot" ADD CONSTRAINT "ClaimTransactionSlot_claimTransactionId_fkey" FOREIGN KEY ("claimTransactionId") REFERENCES "ClaimTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClaimTransactionSlot" ADD CONSTRAINT "ClaimTransactionSlot_inventorySlotId_fkey" FOREIGN KEY ("inventorySlotId") REFERENCES "InventorySlot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivationRequest" ADD CONSTRAINT "ActivationRequest_claimTransactionId_fkey" FOREIGN KEY ("claimTransactionId") REFERENCES "ClaimTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivationRequest" ADD CONSTRAINT "ActivationRequest_handledByAdminId_fkey" FOREIGN KEY ("handledByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarrantyRequest" ADD CONSTRAINT "WarrantyRequest_claimTransactionId_fkey" FOREIGN KEY ("claimTransactionId") REFERENCES "ClaimTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WarrantyRequest" ADD CONSTRAINT "WarrantyRequest_handledByAdminId_fkey" FOREIGN KEY ("handledByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplacementHistory" ADD CONSTRAINT "ReplacementHistory_warrantyRequestId_fkey" FOREIGN KEY ("warrantyRequestId") REFERENCES "WarrantyRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplacementHistory" ADD CONSTRAINT "ReplacementHistory_originalClaimId_fkey" FOREIGN KEY ("originalClaimId") REFERENCES "ClaimTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplacementHistory" ADD CONSTRAINT "ReplacementHistory_replacementTokenId_fkey" FOREIGN KEY ("replacementTokenId") REFERENCES "ClaimToken"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReplacementHistory" ADD CONSTRAINT "ReplacementHistory_issuedByAdminId_fkey" FOREIGN KEY ("issuedByAdminId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramAdmin" ADD CONSTRAINT "TelegramAdmin_adminUserId_fkey" FOREIGN KEY ("adminUserId") REFERENCES "AdminUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "AdminUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;
