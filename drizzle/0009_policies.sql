ALTER TABLE `models` ADD `policies` text;--> statement-breakpoint
ALTER TABLE `providers` ADD `policies` text DEFAULT '[{"type":"consecutive_failures","enabled":true,"count":3}]' NOT NULL;--> statement-breakpoint
ALTER TABLE `usage` ADD `first_token_ms` integer;