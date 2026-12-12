-- Mail copied into LevelUp (build -326). Additive: five new tables.
--
-- Everything here belongs to ONE member (userId) and is read by that member only. What a message
-- says (sender, subject, text) is in the mediumblob columns: compressed, then AES-256-GCM encrypted
-- (server/_core/secrets.ts sealBytes). Those columns, mail_bodies and mail_drafts are left out of
-- LevelUp's backups; folders and which message is filed where are kept, and the text is copied from
-- the mailbox again after a restore.
--
-- mail_messages.box     where the original is: inbox | sent | archive (any other folder) | trash
-- mail_messages.folderId / archived   how the person filed LevelUp's copy; the mailbox never changes
-- mail_messages.goneAt  the original is in the mailbox's Trash or no longer exists
-- mail_sync.sinceAt     copy messages received from this moment on (ms)
CREATE TABLE `mail_messages` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`acct` varchar(16) NOT NULL,
	`extKey` varchar(40) NOT NULL,
	`extId` varchar(512) NOT NULL,
	`threadKey` varchar(40) NOT NULL,
	`src` varchar(40),
	`box` varchar(8) NOT NULL,
	`prevBox` varchar(8),
	`folderId` int,
	`archived` tinyint NOT NULL DEFAULT 0,
	`at` bigint NOT NULL,
	`isRead` tinyint NOT NULL DEFAULT 0,
	`flagged` tinyint NOT NULL DEFAULT 0,
	`hasAtt` tinyint NOT NULL DEFAULT 0,
	`goneAt` bigint,
	`head` mediumblob,
	CONSTRAINT `mail_messages_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_mail_messages_ext` UNIQUE(`userId`,`acct`,`extKey`)
);
--> statement-breakpoint
CREATE INDEX `idx_mail_messages_view` ON `mail_messages` (`userId`,`box`,`at`);
--> statement-breakpoint
CREATE INDEX `idx_mail_messages_folder` ON `mail_messages` (`userId`,`folderId`,`at`);
--> statement-breakpoint
CREATE INDEX `idx_mail_messages_thread` ON `mail_messages` (`userId`,`threadKey`);
--> statement-breakpoint
CREATE TABLE `mail_bodies` (
	`messageId` bigint NOT NULL,
	`userId` int NOT NULL,
	`body` mediumblob,
	CONSTRAINT `mail_bodies_messageId` PRIMARY KEY(`messageId`)
);
--> statement-breakpoint
CREATE INDEX `idx_mail_bodies_user` ON `mail_bodies` (`userId`);
--> statement-breakpoint
CREATE TABLE `mail_folders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`name` varchar(80) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `mail_folders_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_mail_folders_user` ON `mail_folders` (`userId`);
--> statement-breakpoint
CREATE TABLE `mail_sync` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`acct` varchar(16) NOT NULL,
	`email` varchar(320),
	`sinceAt` bigint NOT NULL,
	`state` mediumtext,
	`done` tinyint NOT NULL DEFAULT 0,
	`lastAt` bigint,
	`error` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `mail_sync_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_mail_sync_acct` UNIQUE(`userId`,`acct`)
);
--> statement-breakpoint
CREATE TABLE `mail_drafts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`acct` varchar(16) NOT NULL,
	`mode` varchar(10) NOT NULL DEFAULT 'new',
	`replyTo` bigint,
	`author` varchar(16) NOT NULL DEFAULT 'me',
	`status` varchar(10) NOT NULL DEFAULT 'draft',
	`error` varchar(300),
	`content` mediumblob,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `mail_drafts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_mail_drafts_user` ON `mail_drafts` (`userId`);
