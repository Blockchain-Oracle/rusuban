CREATE TABLE `paper_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text,
	`remote_folder_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `papers` (
	`id` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL,
	`title` text NOT NULL,
	`authors` text,
	`year` integer,
	`venue` text,
	`doi` text,
	`arxiv_id` text,
	`url` text,
	`abstract` text,
	`status` text NOT NULL,
	`note` text,
	`total_pages` integer,
	`pages` text,
	`bytes` integer,
	`box_file_id` text,
	`added_by` text DEFAULT 'you' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`folder_id`) REFERENCES `paper_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `papers_folder_idx` ON `papers` (`folder_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `papers_folder_doi_idx` ON `papers` (`folder_id`,`doi`);