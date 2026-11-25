CREATE TABLE `case_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`case_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`detail` text DEFAULT '{}' NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `case_events_case_idx` ON `case_events` (`case_id`,`at`);--> statement-breakpoint
CREATE TABLE `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`merchant` text NOT NULL,
	`merchant_domain` text,
	`amount_minor` integer,
	`currency` text,
	`recovered_minor` integer,
	`summary` text NOT NULL,
	`deadline` text,
	`stage` text DEFAULT 'found' NOT NULL,
	`thread_id` text,
	`message_id` text NOT NULL,
	`replyable` integer DEFAULT true NOT NULL,
	`box_folder_id` text,
	`approval_id` text,
	`chase_count` integer DEFAULT 0 NOT NULL,
	`next_chase_at` integer,
	`sent_at` integer,
	`jev` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cases_thread_uniq` ON `cases` (`thread_id`);--> statement-breakpoint
CREATE INDEX `cases_stage_idx` ON `cases` (`stage`,`updated_at`);--> statement-breakpoint
CREATE TABLE `money_checks` (
	`message_id` text PRIMARY KEY NOT NULL,
	`thread_id` text,
	`verdict` text NOT NULL,
	`case_id` text,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
