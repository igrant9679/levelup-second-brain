-- Sign-up from the membership website (build -300). Additive: three new tables,
-- no existing table or row is touched, and NO row is inserted (a fresh database
-- made by the migrations must stay empty apart from 0063's workspace 1 — the
-- backup restore depends on that).
--
-- website_memberships: a membership sold on meyousocial.com and the workspace it
--   made (one per workspace; the website's own id is the key). A workspace with a
--   row here is billed by the website, never by LevelUp (it has no
--   workspace_billing row). See server/_core/websiteMembership.ts.
-- signin_links: one-time sign-in links handed to the website (token stored as a
--   SHA-256 hash, 15 minutes, a newer link cancels the older ones of that login).
-- provision_nonces: signatures of provisioning calls already used (each works once).
CREATE TABLE `website_memberships` (
	`id` int AUTO_INCREMENT NOT NULL,
	`source` varchar(40) NOT NULL DEFAULT 'meyousocial',
	`externalId` varchar(120) NOT NULL,
	`workspaceId` int NOT NULL,
	`loginId` int NOT NULL,
	`plan` varchar(40) NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'active',
	`seats` int,
	`email` varchar(320) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `website_memberships_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_website_memberships_ext` UNIQUE(`source`,`externalId`),
	CONSTRAINT `uq_website_memberships_ws` UNIQUE(`workspaceId`)
);
--> statement-breakpoint
CREATE INDEX `idx_website_memberships_login` ON `website_memberships` (`loginId`);
--> statement-breakpoint
CREATE TABLE `signin_links` (
	`tokenHash` varchar(64) NOT NULL,
	`userId` int NOT NULL,
	`loginId` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`expiresAt` timestamp NOT NULL,
	`usedAt` timestamp NULL,
	CONSTRAINT `signin_links_tokenHash` PRIMARY KEY(`tokenHash`)
);
--> statement-breakpoint
CREATE INDEX `idx_signin_links_login` ON `signin_links` (`loginId`,`createdAt`);
--> statement-breakpoint
CREATE TABLE `provision_nonces` (
	`sigHash` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `provision_nonces_sigHash` PRIMARY KEY(`sigHash`)
);
--> statement-breakpoint
CREATE INDEX `idx_provision_nonces_created` ON `provision_nonces` (`createdAt`);
