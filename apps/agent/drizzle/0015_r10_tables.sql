CREATE TABLE `tables` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text,
	`title` text NOT NULL,
	`source` text,
	`columns` text NOT NULL,
	`rows` text NOT NULL,
	`chart` text,
	`truncated` integer DEFAULT false NOT NULL,
	`drive` text,
	`box` text,
	`refreshed_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tables_conversation_idx` ON `tables` (`conversation_id`,`created_at`);