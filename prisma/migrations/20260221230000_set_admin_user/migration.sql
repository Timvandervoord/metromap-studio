-- Intentionally empty. This migration used to create a fixed admin account; the
-- first admin now comes from ADMIN_EMAIL at startup (see ensureAdmin()). The file
-- stays because existing databases have it recorded as applied.
SELECT 1;
