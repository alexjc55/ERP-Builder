CREATE TABLE "project_document_policies" (
	"entity_id" integer PRIMARY KEY NOT NULL,
	"project_entity_id" integer NOT NULL,
	"project_relation_field_key" text
);
--> statement-breakpoint
CREATE TABLE "project_document_revisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"file" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"owner_id" integer,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"current_revision_id" integer,
	"archived" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"entity_id" integer NOT NULL,
	"record_id" integer NOT NULL,
	"page_id" integer,
	"message" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_rule_schedules" (
	"automation_id" integer PRIMARY KEY NOT NULL,
	"config_hash" text NOT NULL,
	"next_check_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_rule_states" (
	"id" serial PRIMARY KEY NOT NULL,
	"automation_id" integer NOT NULL,
	"record_id" integer NOT NULL,
	"subject_key" text NOT NULL,
	"anchor" text NOT NULL,
	"run_count" integer DEFAULT 0 NOT NULL,
	"last_fired_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "activity_settings" (
	"entity_id" integer PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_tasks" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" integer NOT NULL,
	"record_id" integer NOT NULL,
	"page_id" integer,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"kind" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"assignee_id" integer NOT NULL,
	"creator_id" integer,
	"status" text DEFAULT 'open' NOT NULL,
	"result" text DEFAULT '' NOT NULL,
	"reminder_minutes" integer,
	"reminder_at" timestamp with time zone,
	"reminder_sent_at" timestamp with time zone,
	"automation_id" integer,
	"action_key" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_id" integer NOT NULL,
	"record_id" integer NOT NULL,
	"task_id" integer,
	"actor_id" integer,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"outcome" text DEFAULT 'none' NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_policies" (
	"entity_id" integer PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"number_field_id" integer,
	"vat_field_id" integer,
	"prefix" text DEFAULT '' NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL,
	"default_vat_rate" numeric(5, 2) DEFAULT '18' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_transfers" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_key" text NOT NULL,
	"document_selections" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"file_selections" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_record_id" integer NOT NULL,
	"target_record_id" integer NOT NULL,
	"intermediate_record_id" integer,
	"actor_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_transfers_request_key_unique" UNIQUE("request_key")
);
--> statement-breakpoint
CREATE TABLE "transfer_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"transfer_id" integer NOT NULL,
	"source_line_id" integer NOT NULL,
	"target_line_id" integer NOT NULL,
	"quantity_field_key" text NOT NULL,
	"quantity" numeric(20, 6) NOT NULL,
	CONSTRAINT "transfer_source_line_once" UNIQUE("transfer_id","source_line_id")
);
--> statement-breakpoint
CREATE TABLE "transfer_policies" (
	"entity_id" integer PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"automation_id" integer,
	"config" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "card_style_presets" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"appearance" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_column_widths" (
	"user_id" integer NOT NULL,
	"scope_key" text NOT NULL,
	"widths_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_column_widths_user_id_scope_key_pk" PRIMARY KEY("user_id","scope_key")
);
--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "hide_in_menu" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_fields" ADD COLUMN "text_format_json" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_fields" ADD COLUMN "default_value_source" text;--> statement-breakpoint
ALTER TABLE "entity_fields" ADD COLUMN "copy_value_config_json" jsonb;--> statement-breakpoint
ALTER TABLE "entity_fields" ADD COLUMN "numbering_config_json" jsonb DEFAULT '{"prefix":"","nextNumber":1,"minDigits":0}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_statuses" ADD COLUMN "required_documents_json" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_records" ADD COLUMN "labels" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "default_vat_rate" numeric(5, 2) DEFAULT '18' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_document_policies" ADD CONSTRAINT "project_document_policies_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_document_policies" ADD CONSTRAINT "project_document_policies_project_entity_id_entities_id_fk" FOREIGN KEY ("project_entity_id") REFERENCES "public"."entities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_document_revisions" ADD CONSTRAINT "project_document_revisions_document_id_project_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."project_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_project_id_entity_records_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."entity_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_documents" ADD CONSTRAINT "project_documents_owner_id_entity_records_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."entity_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_notifications" ADD CONSTRAINT "activity_notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_notifications" ADD CONSTRAINT "activity_notifications_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_notifications" ADD CONSTRAINT "activity_notifications_record_id_entity_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."entity_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_rule_schedules" ADD CONSTRAINT "activity_rule_schedules_automation_id_entity_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."entity_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_rule_states" ADD CONSTRAINT "activity_rule_states_automation_id_entity_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."entity_automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_rule_states" ADD CONSTRAINT "activity_rule_states_record_id_entity_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."entity_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_settings" ADD CONSTRAINT "activity_settings_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_tasks" ADD CONSTRAINT "activity_tasks_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_tasks" ADD CONSTRAINT "activity_tasks_record_id_entity_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."entity_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_tasks" ADD CONSTRAINT "activity_tasks_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_tasks" ADD CONSTRAINT "activity_tasks_creator_id_users_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_tasks" ADD CONSTRAINT "activity_tasks_automation_id_entity_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."entity_automations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_activity" ADD CONSTRAINT "record_activity_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_activity" ADD CONSTRAINT "record_activity_record_id_entity_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."entity_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_activity" ADD CONSTRAINT "record_activity_task_id_activity_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."activity_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_activity" ADD CONSTRAINT "record_activity_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_policies" ADD CONSTRAINT "document_policies_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_policies" ADD CONSTRAINT "document_policies_number_field_id_entity_fields_id_fk" FOREIGN KEY ("number_field_id") REFERENCES "public"."entity_fields"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_policies" ADD CONSTRAINT "document_policies_vat_field_id_entity_fields_id_fk" FOREIGN KEY ("vat_field_id") REFERENCES "public"."entity_fields"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_transfers" ADD CONSTRAINT "record_transfers_source_record_id_entity_records_id_fk" FOREIGN KEY ("source_record_id") REFERENCES "public"."entity_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_transfers" ADD CONSTRAINT "record_transfers_target_record_id_entity_records_id_fk" FOREIGN KEY ("target_record_id") REFERENCES "public"."entity_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_transfers" ADD CONSTRAINT "record_transfers_intermediate_record_id_entity_records_id_fk" FOREIGN KEY ("intermediate_record_id") REFERENCES "public"."entity_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_transfers" ADD CONSTRAINT "record_transfers_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_transfer_id_record_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."record_transfers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_source_line_id_entity_records_id_fk" FOREIGN KEY ("source_line_id") REFERENCES "public"."entity_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_allocations" ADD CONSTRAINT "transfer_allocations_target_line_id_entity_records_id_fk" FOREIGN KEY ("target_line_id") REFERENCES "public"."entity_records"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_policies" ADD CONSTRAINT "transfer_policies_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_column_widths" ADD CONSTRAINT "user_column_widths_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_notifications_dedupe_idx" ON "activity_notifications" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "activity_notifications_user_idx" ON "activity_notifications" USING btree ("user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "activity_rule_states_unique" ON "activity_rule_states" USING btree ("automation_id","record_id","subject_key");--> statement-breakpoint
CREATE INDEX "activity_tasks_record_idx" ON "activity_tasks" USING btree ("record_id","status","due_at");--> statement-breakpoint
CREATE INDEX "activity_tasks_assignee_idx" ON "activity_tasks" USING btree ("assignee_id","status","due_at");--> statement-breakpoint
CREATE INDEX "activity_tasks_reminder_idx" ON "activity_tasks" USING btree ("reminder_at") WHERE "activity_tasks"."status" = 'open' AND "activity_tasks"."reminder_sent_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_tasks_rule_open_unique" ON "activity_tasks" USING btree ("automation_id","record_id","assignee_id","action_key") WHERE "activity_tasks"."status" = 'open' AND "activity_tasks"."automation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "record_activity_feed_idx" ON "record_activity" USING btree ("record_id","id");--> statement-breakpoint
CREATE INDEX "record_activity_latest_idx" ON "record_activity" USING btree ("record_id","occurred_at","id") WHERE NOT "record_activity"."deleted";--> statement-breakpoint
CREATE INDEX "record_activity_contact_idx" ON "record_activity" USING btree ("record_id","kind","occurred_at") WHERE NOT "record_activity"."deleted";