CREATE TABLE `calls` (
	`id` text PRIMARY KEY NOT NULL,
	`case_id` text,
	`conversation_id` text,
	`approval_id` text,
	`business` text NOT NULL,
	`to_number` text NOT NULL,
	`goal` text NOT NULL,
	`may_agree` text NOT NULL,
	`status` text DEFAULT 'awaiting_ok' NOT NULL,
	`eleven_conversation_id` text,
	`call_sid` text,
	`started_at` integer,
	`ended_at` integer,
	`duration_secs` integer,
	`transcript` text,
	`summary` text,
	`outcome` text,
	`error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `calls_status_idx` ON `calls` (`status`,`updated_at`);--> statement-breakpoint
CREATE INDEX `calls_case_idx` ON `calls` (`case_id`);