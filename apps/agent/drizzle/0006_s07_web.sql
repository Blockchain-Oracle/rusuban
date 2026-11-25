CREATE TABLE `errands` (
	`id` text PRIMARY KEY NOT NULL,
	`plan` text NOT NULL,
	`status` text DEFAULT 'awaiting_ok' NOT NULL,
	`approval_id` text,
	`conversation_id` text,
	`session_id` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`result` text,
	`cart_total_minor` integer,
	`error` text,
	`started_at` integer,
	`ended_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `errands_status_idx` ON `errands` (`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `watcher_hits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`watcher_id` text NOT NULL,
	`summary` text NOT NULL,
	`value` text DEFAULT '{}' NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `watcher_hits_watcher_idx` ON `watcher_hits` (`watcher_id`,`at`);--> statement-breakpoint
CREATE TABLE `watchers` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`domain` text NOT NULL,
	`want` text NOT NULL,
	`kind` text NOT NULL,
	`target_minor` integer,
	`currency` text,
	`cadence_minutes` integer NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`title` text,
	`last_hash` text,
	`last_checked_at` integer,
	`last_value` text,
	`last_error` text,
	`hit_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `watchers_status_idx` ON `watchers` (`status`);