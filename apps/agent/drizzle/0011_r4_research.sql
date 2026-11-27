CREATE TABLE `research` (
	`id` text PRIMARY KEY NOT NULL,
	`question` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`conversation_id` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`brief` text,
	`error` text,
	`box_file_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `research_updated_idx` ON `research` (`updated_at`);