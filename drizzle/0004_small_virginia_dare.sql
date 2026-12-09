CREATE TABLE `request_details` (
	`usage_id` integer PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`method` text NOT NULL,
	`request_headers` text NOT NULL,
	`request_body` text,
	`response_status` integer,
	`response_headers` text NOT NULL,
	`response_body` text,
	`error` text,
	FOREIGN KEY (`usage_id`) REFERENCES `usage`(`id`) ON UPDATE no action ON DELETE cascade
);
