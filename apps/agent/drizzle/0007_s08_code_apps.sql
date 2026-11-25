CREATE TABLE `app_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`app_id` text NOT NULL,
	`version` integer NOT NULL,
	`html` text NOT NULL,
	`html_hash` text NOT NULL,
	`scopes` text NOT NULL,
	`approval_id` text,
	`published_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_versions_app_version_idx` ON `app_versions` (`app_id`,`version`);--> statement-breakpoint
CREATE TABLE `code_files` (
	`task_id` text NOT NULL,
	`path` text NOT NULL,
	`status` text NOT NULL,
	`mode` text NOT NULL,
	`sha256` text,
	`content` blob,
	`binary` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`task_id`, `path`)
);
--> statement-breakpoint
CREATE TABLE `code_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`repo` text NOT NULL,
	`base_branch` text NOT NULL,
	`base_sha` text,
	`task` text NOT NULL,
	`engine` text NOT NULL,
	`auth` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`conversation_id` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`last_seq` integer DEFAULT 0 NOT NULL,
	`summary` text,
	`notes` text DEFAULT '[]' NOT NULL,
	`diff` text,
	`diff_truncated` integer DEFAULT false NOT NULL,
	`stat` text,
	`tests` text,
	`usage` text,
	`error` text,
	`approval_id` text,
	`pr_number` integer,
	`pr_url` text,
	`branch` text,
	`started_at` integer,
	`ended_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `code_tasks_status_idx` ON `code_tasks` (`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `mini_apps` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`want` text NOT NULL,
	`scopes` text NOT NULL,
	`status` text DEFAULT 'building' NOT NULL,
	`engine` text NOT NULL,
	`auth` text NOT NULL,
	`draft_html` text,
	`draft_hash` text,
	`published_version` integer,
	`published_html` text,
	`published_hash` text,
	`published_scopes` text,
	`published_at` integer,
	`approval_id` text,
	`job_id` text,
	`steps` text DEFAULT '[]' NOT NULL,
	`last_seq` integer DEFAULT 0 NOT NULL,
	`summary` text,
	`error` text,
	`conversation_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mini_apps_status_idx` ON `mini_apps` (`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `share_links` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`token` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`version` integer NOT NULL,
	`snapshot` text NOT NULL,
	`snapshot_hash` text NOT NULL,
	`approval_id` text,
	`views` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_token_unique` ON `share_links` (`token`);--> statement-breakpoint
CREATE INDEX `share_links_app_idx` ON `share_links` (`app_id`);