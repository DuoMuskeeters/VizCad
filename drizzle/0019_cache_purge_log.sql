CREATE TABLE `cache_purge_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`reason` text NOT NULL,
	`subject` text,
	`sample` text NOT NULL,
	`targets` integer NOT NULL,
	`host` integer NOT NULL,
	`createdAt` integer NOT NULL,
	`purged` integer DEFAULT 0 NOT NULL,
	`dropped` integer DEFAULT 0 NOT NULL,
	`lastError` text,
	CONSTRAINT "cache_purge_log_counts_check" CHECK("cache_purge_log"."targets" >= 0 AND "cache_purge_log"."purged" >= 0 AND "cache_purge_log"."dropped" >= 0),
	CONSTRAINT "cache_purge_log_length_check" CHECK(length("cache_purge_log"."reason") <= 40 AND ("cache_purge_log"."subject" IS NULL OR length("cache_purge_log"."subject") <= 200) AND length("cache_purge_log"."sample") <= 2048 AND ("cache_purge_log"."lastError" IS NULL OR length("cache_purge_log"."lastError") <= 200))
);
--> statement-breakpoint
ALTER TABLE `cache_purges` ADD `logId` integer;--> statement-breakpoint
CREATE INDEX `cache_purges_log_idx` ON `cache_purges` (`logId`);