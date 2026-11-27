CREATE TABLE `payment_checks` (
	`message_id` text PRIMARY KEY NOT NULL,
	`verdict` text NOT NULL,
	`payment_id` text,
	`at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant` text NOT NULL,
	`merchant_domain` text,
	`product` text,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`recurring` integer DEFAULT false NOT NULL,
	`period` text,
	`card_last4` text,
	`occurred_at` integer NOT NULL,
	`message_id` text NOT NULL,
	`thread_id` text,
	`sources` text DEFAULT '[]' NOT NULL,
	`paid_later_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `payments_at_idx` ON `payments` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `payments_amount_idx` ON `payments` (`currency`,`amount_minor`,`occurred_at`);