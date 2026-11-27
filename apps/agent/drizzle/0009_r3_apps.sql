CREATE TABLE `linked_apps` (
	`slug` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`logo` text,
	`status` text NOT NULL,
	`auth_config_id` text,
	`account_id` text,
	`redirect_url` text,
	`status_reason` text,
	`version` text,
	`categories` text DEFAULT '[]' NOT NULL,
	`feed` text,
	`started_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`connected_at` integer,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
