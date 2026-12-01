import path from "node:path";
import fs from "node:fs";
import { getEnv, logger } from "@home-digital/config";
import { dispatchPendingNotifications, sweepExpiredTokensAndReservations } from "@home-digital/core";
import { createAdminBot } from "./bot.js";

// Load root .env automatically in local development (Node 20.12+/22+ built-in)
const envCandidates = [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "../../.env"),
];
for (const envPath of envCandidates) {
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
    try {
      process.loadEnvFile(envPath);
      break;
    } catch {
      // Ignore if already loaded by container environment
    }
  }
}

async function main() {
  const env = getEnv();

  if (!env.TELEGRAM_BOT_ENABLED || !env.TELEGRAM_BOT_TOKEN) {
    logger.warn(
      "Telegram bot is disabled or TELEGRAM_BOT_TOKEN is empty. Running in standby mode."
    );
    // Keep lightweight standby process alive for Docker Compose without crashing
    const timer = setInterval(() => {
      sweepExpiredTokensAndReservations().catch((err) =>
        logger.error("Periodic reservation sweep failed", { error: String(err) })
      );
    }, 60000);
    process.on("SIGTERM", () => {
      clearInterval(timer);
      process.exit(0);
    });
    return;
  }

  const bot = createAdminBot(env.TELEGRAM_BOT_TOKEN);

  // Periodic transactional outbox dispatcher & expired reservation sweeper
  const outboxTimer = setInterval(async () => {
    try {
      await dispatchPendingNotifications(async (chatId, text) => {
        await bot.api.sendMessage(chatId, text, { parse_mode: "MarkdownV2" });
      });
    } catch (err) {
      logger.error("Notification outbox worker tick failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, env.TELEGRAM_OUTBOX_POLL_MS);

  const sweepTimer = setInterval(async () => {
    try {
      await sweepExpiredTokensAndReservations();
    } catch (err) {
      logger.error("Periodic reservation sweep failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, 60000);

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down Telegram bot gracefully...`);
    clearInterval(outboxTimer);
    clearInterval(sweepTimer);
    await bot.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  logger.info("Starting HOME DIGITAL Telegram Admin Bot...");
  await bot.start();
}

main().catch((err) => {
  logger.error("Fatal error starting Telegram bot", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
