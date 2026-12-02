CREATE TABLE "tcms_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tcms_user_id" text NOT NULL,
	"work_date" date NOT NULL,
	"shift_no" integer NOT NULL,
	"source_row_id" integer,
	"day_type" text,
	"leave_type" integer DEFAULT 0 NOT NULL,
	"schedule_id" integer DEFAULT 0 NOT NULL,
	"att_in" text,
	"att_break" text,
	"att_resume" text,
	"att_out" text,
	"att_ot" text,
	"att_done" text,
	"work_hour" numeric(4, 2),
	"ot_hour" numeric(4, 2),
	"diff_ot_hour" numeric(4, 2),
	"short_hour" numeric(4, 2),
	"has_miss_punch" boolean DEFAULT false NOT NULL,
	"remark_code" integer DEFAULT 0 NOT NULL,
	"source_created_at" timestamp with time zone,
	"source_updated_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"first_ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ingested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tcms_sync_state" (
	"id" text PRIMARY KEY DEFAULT 'tcms' NOT NULL,
	"last_contact_at" timestamp with time zone,
	"last_profiles_sync_at" timestamp with time zone,
	"last_attendance_sync_at" timestamp with time zone,
	"stale_alerted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "tcms_user_profile" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tcms_user_id" text NOT NULL,
	"tcms_user_id_num" integer GENERATED ALWAYS AS (CASE WHEN tcms_user_id ~ '^[0-9]{1,18}$' THEN CASE WHEN tcms_user_id::bigint <= 2147483647 THEN tcms_user_id::integer END END) STORED,
	"tcms_auto_no" integer,
	"first_name" text,
	"last_name" text,
	"suspended_date" date,
	"tcms_created_at" timestamp with time zone,
	"tcms_updated_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_synced_at" timestamp with time zone NOT NULL,
	"missing_from_source_at" timestamp with time zone,
	"hr_notified_at" timestamp with time zone,
	CONSTRAINT "tcms_user_profile_tcms_user_id_unique" UNIQUE("tcms_user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "tcms_attendance_user_date_shift_idx" ON "tcms_attendance" USING btree ("tcms_user_id","work_date","shift_no");--> statement-breakpoint
CREATE INDEX "tcms_attendance_work_date_idx" ON "tcms_attendance" USING btree ("work_date");--> statement-breakpoint
CREATE INDEX "tcms_user_profile_id_num_idx" ON "tcms_user_profile" USING btree ("tcms_user_id_num");