CREATE INDEX `file_versions_r2key_idx` ON `file_versions` (`r2Key`);--> statement-breakpoint
CREATE INDEX `file_versions_thumbnail_r2key_idx` ON `file_versions` (`thumbnailR2Key`) WHERE "file_versions"."thumbnailR2Key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `file_versions_derivative_r2key_idx` ON `file_versions` (`derivativeR2Key`) WHERE "file_versions"."derivativeR2Key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `files_thumbnail_r2key_idx` ON `files` (`thumbnailR2Key`) WHERE "files"."thumbnailR2Key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `files_derivative_r2key_idx` ON `files` (`derivativeR2Key`) WHERE "files"."derivativeR2Key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `share_links_file_idx` ON `share_links` (`fileId`);