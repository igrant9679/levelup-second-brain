-- Team updates and messages (build -354). Additive: three new tables, no rows inserted.
--
-- chat_threads   a conversation: about a task (ref "task:<owner>:<task id>"), between two people
--                (ref "dm:<low>:<high>") or in a small group. everyDays / dueDay / askedDay: how often the
--                task's owner wants an update, when the next one is due and when it was last asked for.
-- chat_members   who is in it, how far they have read, and how far they were emailed about it.
-- chat_messages  what was said. title and body are encrypted (server/_core/secrets.ts).
CREATE TABLE `chat_threads` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`kind` varchar(8) NOT NULL,
	`ref` varchar(120) NOT NULL,
	`taskOwnerId` int,
	`taskId` varchar(40),
	`title` text,
	`createdBy` int NOT NULL,
	`everyDays` int NOT NULL DEFAULT 0,
	`dueDay` varchar(10),
	`askedDay` varchar(10),
	`lastAt` bigint NOT NULL,
	`changedAt` bigint NOT NULL,
	`createdAt` bigint NOT NULL,
	CONSTRAINT `chat_threads_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_chat_threads_ref` UNIQUE(`ref`)
);
--> statement-breakpoint
CREATE TABLE `chat_members` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`threadId` int NOT NULL,
	`userId` int NOT NULL,
	`lastReadId` int NOT NULL DEFAULT 0,
	`emailedId` int NOT NULL DEFAULT 0,
	`muted` tinyint NOT NULL DEFAULT 0,
	`leftAt` bigint,
	CONSTRAINT `chat_members_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_chat_members` UNIQUE(`threadId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`workspaceId` int NOT NULL,
	`threadId` int NOT NULL,
	`userId` int NOT NULL,
	`kind` varchar(10) NOT NULL,
	`body` text,
	`data` text,
	`createdAt` bigint NOT NULL,
	`editedAt` bigint,
	`deletedAt` bigint,
	CONSTRAINT `chat_messages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_chat_threads_ws` ON `chat_threads` (`workspaceId`);--> statement-breakpoint
CREATE INDEX `idx_chat_threads_every` ON `chat_threads` (`everyDays`);--> statement-breakpoint
CREATE INDEX `idx_chat_members_user` ON `chat_members` (`userId`);--> statement-breakpoint
CREATE INDEX `idx_chat_messages_thread` ON `chat_messages` (`threadId`,`id`);