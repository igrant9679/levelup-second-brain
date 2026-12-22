-- About me + Hedy (build -349). Additive: two new tables and two new columns, no rows inserted.
--
-- about_me          one row per member: the profile LevelUp keeps current from that member's own workspace.
--                   sections / edits / log / resume are compressed + AES-256-GCM encrypted
--                   (server/_core/secrets.ts), private to the member, left out of backups and the export.
-- meeting_sources   a member's own connection to an outside recorder (Hedy). apiKey and hookSecret are
--                   encrypted; hookToken is the random part of the webhook address.
-- meetings.extRef   "hedy:<sessionId>" for an imported meeting; unique per member, so nothing is imported twice.
-- meeting_texts.extra  what the recorder wrote itself (recap, minutes, highlights, to-dos), sealed.
CREATE TABLE `about_me` (
	`userId` int NOT NULL,
	`enabled` tinyint NOT NULL DEFAULT 0,
	`sections` mediumblob,
	`edits` mediumblob,
	`log` mediumblob,
	`resume` mediumblob,
	`cursor` text,
	`lastRunAt` bigint,
	`lastFullAt` bigint,
	`error` varchar(300),
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `about_me_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `meeting_sources` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`source` varchar(16) NOT NULL,
	`region` varchar(4) NOT NULL DEFAULT 'us',
	`apiKey` text,
	`hookId` varchar(80),
	`hookSecret` text,
	`hookToken` varchar(48) NOT NULL,
	`accountLabel` varchar(200),
	`contextId` varchar(80),
	`contextHash` varchar(40),
	`settings` text,
	`lastSyncAt` bigint,
	`lastError` varchar(300),
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `meeting_sources_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_meeting_sources_user` UNIQUE(`userId`,`source`),
	CONSTRAINT `uq_meeting_sources_token` UNIQUE(`hookToken`)
);
--> statement-breakpoint
ALTER TABLE `meetings` ADD `extRef` varchar(80);--> statement-breakpoint
ALTER TABLE `meeting_texts` ADD `extra` mediumblob;--> statement-breakpoint
ALTER TABLE `meetings` ADD CONSTRAINT `uq_meetings_ext` UNIQUE(`userId`,`extRef`);