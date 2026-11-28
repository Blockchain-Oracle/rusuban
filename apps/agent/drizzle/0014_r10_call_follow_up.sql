ALTER TABLE `calls` ADD `follow_up` text;--> statement-breakpoint
ALTER TABLE `calls` ADD `recording` text;--> statement-breakpoint
ALTER TABLE `calls` ADD `recording_bytes` integer;--> statement-breakpoint
ALTER TABLE `calls` ADD `agreed` text;--> statement-breakpoint
ALTER TABLE `calls` ADD `follow_ups` text;--> statement-breakpoint
CREATE INDEX `calls_follow_up_idx` ON `calls` (`follow_up`);--> statement-breakpoint
UPDATE `calls` SET `recording` = 'pending' WHERE `eleven_conversation_id` IS NOT NULL AND `status` IN ('done', 'failed');
