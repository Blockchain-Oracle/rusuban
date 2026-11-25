CREATE TABLE `briefs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`day` text NOT NULL,
	`body` text NOT NULL,
	`pushed_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `briefs_day_unique` ON `briefs` (`day`);--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text NOT NULL,
	`thread_id` text,
	`url` text,
	`title` text NOT NULL,
	`sender` text,
	`sender_address` text,
	`preview` text,
	`occurred_at` integer NOT NULL,
	`detail` text DEFAULT '{}' NOT NULL,
	`bucket` text DEFAULT 'pending' NOT NULL,
	`urgency` real,
	`why` text,
	`triage` text,
	`status` text DEFAULT 'open' NOT NULL,
	`hidden_until` integer,
	`snoozed_until` integer,
	`triaged_at` integer,
	`triage_attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `items_source_ext_uniq` ON `items` (`source`,`external_id`);--> statement-breakpoint
CREATE INDEX `items_bucket_idx` ON `items` (`bucket`,`status`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `items_occurred_idx` ON `items` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `memories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source` text NOT NULL,
	`fact` text NOT NULL,
	`provenance` text DEFAULT '{}' NOT NULL,
	`pinecone_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `memories_source_idx` ON `memories` (`source`,`deleted_at`);