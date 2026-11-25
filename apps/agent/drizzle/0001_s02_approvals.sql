CREATE TABLE `approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text,
	`tool_call_id` text,
	`conversation_id` text,
	`job_id` text,
	`group_id` text,
	`kind` text NOT NULL,
	`action` text NOT NULL,
	`payload` text NOT NULL,
	`action_hash` text NOT NULL,
	`equivalence_hash` text NOT NULL,
	`preview` text NOT NULL,
	`basis` text,
	`trust` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`decision` text,
	`rule_id` integer,
	`decided_by_device_id` text,
	`decided_at` integer,
	`supersedes_id` text,
	`remind_at` integer,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`result` text,
	`undo` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `approvals_run_call_uniq` ON `approvals` (`run_id`,`tool_call_id`);--> statement-breakpoint
CREATE INDEX `approvals_status_idx` ON `approvals` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `approvals_equiv_idx` ON `approvals` (`equivalence_hash`,`status`);--> statement-breakpoint
CREATE INDEX `approvals_conversation_idx` ON `approvals` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `approvals_group_idx` ON `approvals` (`group_id`);--> statement-breakpoint
CREATE TABLE `rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scope` text NOT NULL,
	`conversation_id` text,
	`kind` text NOT NULL,
	`target` text DEFAULT '*' NOT NULL,
	`effect` text NOT NULL,
	`origin_approval_id` text,
	`note` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE INDEX `rules_kind_idx` ON `rules` (`kind`,`revoked_at`);