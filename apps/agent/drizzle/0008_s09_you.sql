CREATE TABLE `routine_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`ms` integer DEFAULT 0 NOT NULL,
	`outcome` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE INDEX `routine_runs_key_at_idx` ON `routine_runs` (`key`,`at`);--> statement-breakpoint
CREATE TABLE `routines` (
	`id` text PRIMARY KEY NOT NULL,
	`definition` text NOT NULL,
	`previous` text,
	`enabled` integer DEFAULT true NOT NULL,
	`conversation_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
ALTER TABLE `memories` ADD `off_at` integer;