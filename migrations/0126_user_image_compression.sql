-- Per-account preference for compressing note images before upload.
-- NULL means the account has not chosen yet; clients keep the default (enabled).
ALTER TABLE users ADD COLUMN image_compression_enabled INTEGER;