BEGIN;

ALTER TABLE "AdminUser" ADD COLUMN "username" VARCHAR(32);

WITH candidates AS (
  SELECT id, CASE
    WHEN lower(btrim(name)) ~ '^[a-z0-9][a-z0-9._-]{2,31}$' THEN lower(btrim(name))
    WHEN lower(split_part(email, '@', 1)) ~ '^[a-z0-9][a-z0-9._-]{2,31}$' THEN lower(split_part(email, '@', 1))
  END AS username
  FROM "AdminUser"
), unique_candidates AS (
  SELECT username FROM candidates WHERE username IS NOT NULL GROUP BY username HAVING count(*) = 1
)
UPDATE "AdminUser" AS admin
SET username = candidates.username
FROM candidates JOIN unique_candidates USING (username)
WHERE admin.id = candidates.id;

CREATE UNIQUE INDEX "AdminUser_username_key" ON "AdminUser"("username");

COMMIT;
