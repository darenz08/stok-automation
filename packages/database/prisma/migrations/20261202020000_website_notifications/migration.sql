-- Keep previous delivery records and audit actors intact.
ALTER TABLE "NotificationOutbox" ALTER COLUMN "channel" SET DEFAULT 'WEB';
DELETE FROM "SystemSetting" WHERE "key" = 'notifications.telegram_enabled';
