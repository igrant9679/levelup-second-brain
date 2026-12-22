-- Meetings (build -347). Additive: two new tables, no rows inserted.
--
-- A meeting belongs to ONE member (userId) and is read by that member only. What was said and what
-- LevelUp made of it (title, people, transcript, summary) is in the mediumblob columns: compressed,
-- then AES-256-GCM encrypted (server/_core/secrets.ts). `head` and all of meeting_texts are left out
-- of LevelUp's backups and of the owner's export.
--
-- meetings.status     queued | transcribing | analyzing | ready | failed
-- meetings.source     paste | file (a transcript file) | audio (a recording)
-- meetings.at         when the meeting was held (ms)
-- meetings.minutes    transcription minutes counted for this meeting
-- meetings.audioFile  files.publicId of the recording while it exists (never sent to the browser)
-- meetings.deletedAt  in the trash since (ms); removed for good after 30 days
CREATE TABLE `meetings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'queued',
	`source` varchar(12) NOT NULL DEFAULT 'paste',
	`sessionType` varchar(24) NOT NULL DEFAULT 'general',
	`at` bigint NOT NULL,
	`durationSec` int NOT NULL DEFAULT 0,
	`minutes` int NOT NULL DEFAULT 0,
	`keepAudio` tinyint NOT NULL DEFAULT 0,
	`audioFile` varchar(64),
	`audioType` varchar(80),
	`tries` int NOT NULL DEFAULT 0,
	`error` varchar(300),
	`head` mediumblob,
	`createdAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	`deletedAt` bigint,
	CONSTRAINT `meetings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_meetings_user` ON `meetings` (`userId`,`at`);
--> statement-breakpoint
CREATE INDEX `idx_meetings_status` ON `meetings` (`status`);
--> statement-breakpoint
CREATE TABLE `meeting_texts` (
	`meetingId` int NOT NULL,
	`userId` int NOT NULL,
	`transcript` mediumblob,
	`result` mediumblob,
	CONSTRAINT `meeting_texts_meetingId` PRIMARY KEY(`meetingId`)
);
--> statement-breakpoint
CREATE INDEX `idx_meeting_texts_user` ON `meeting_texts` (`userId`);
