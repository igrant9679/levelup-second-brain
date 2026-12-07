-- AI spending (build -305). Additive: one new table, NO row inserted.
--
-- ai_usage: one row per (UTC day, workspace, member, provider, model, key) with
-- running totals — calls, input / output tokens and the cost in millionths of a
-- US dollar. `estimatedMicros` is the part of the cost LevelUp worked out from
-- published prices (OpenAI / Anthropic / Google answers carry tokens but no
-- price); the rest was reported by the provider itself (OpenRouter). Calls with
-- no price at all are counted in `unpricedCalls`. `keySource`: platform =
-- LevelUp's own key (LevelUp pays), workspace = the workspace's own key, typed =
-- a key typed in the browser, builtin = the built-in model.
-- Written only by server/_core/aiUsage.ts; workspace 0 / member 0 = work done
-- for no one in particular (startup, system jobs).
CREATE TABLE `ai_usage` (
	`day` varchar(10) NOT NULL,
	`workspaceId` int NOT NULL DEFAULT 0,
	`userId` int NOT NULL DEFAULT 0,
	`provider` varchar(16) NOT NULL,
	`model` varchar(120) NOT NULL DEFAULT '',
	`keySource` varchar(12) NOT NULL,
	`calls` int NOT NULL DEFAULT 0,
	`inputTokens` bigint NOT NULL DEFAULT 0,
	`outputTokens` bigint NOT NULL DEFAULT 0,
	`costMicros` bigint NOT NULL DEFAULT 0,
	`estimatedMicros` bigint NOT NULL DEFAULT 0,
	`unpricedCalls` int NOT NULL DEFAULT 0,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `ai_usage_pk` PRIMARY KEY(`day`,`workspaceId`,`userId`,`provider`,`model`,`keySource`)
);
--> statement-breakpoint
CREATE INDEX `idx_ai_usage_ws_day` ON `ai_usage` (`workspaceId`,`day`);
