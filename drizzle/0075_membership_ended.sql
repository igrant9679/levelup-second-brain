-- When a website membership ended (build -357). Additive: one nullable column, no row is changed.
--
-- website_memberships.endedAt: set when the status becomes cancelled or expired, cleared when the
--   membership runs again. 30 days after it the workspace is listed for the operator as due for
--   deletion (server/_core/membershipEnd.ts); nothing is deleted by itself.
-- Memberships that had already ended stay NULL here ON PURPOSE: updatedAt is not the day they ended,
-- and an old date would make them due at once. The server gives each the day it first notices it
-- (stampMissingEndDates), so everyone gets the full 30 days and the emails. The same rule covers a
-- database restored from a backup made before this column.
ALTER TABLE `website_memberships` ADD `endedAt` timestamp;
