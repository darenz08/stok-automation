import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url:
      process.env.DATABASE_URL ??
      "postgresql://hd_claim_user:hd_claim_dev_password_2026@localhost:5439/home_digital_claim?schema=public",
  },
});
