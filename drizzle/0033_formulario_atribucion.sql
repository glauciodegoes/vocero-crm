ALTER TABLE "contact" ADD COLUMN "email" text;--> statement-breakpoint
CREATE TABLE "lead_submission" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"submission_id" text NOT NULL,
	"contact_id" text,
	"lead_id" text,
	"source" jsonb NOT NULL,
	"consent" jsonb NOT NULL,
	"answers" jsonb NOT NULL,
	"received_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lead_submission" ADD CONSTRAINT "lead_submission_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_submission" ADD CONSTRAINT "lead_submission_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_submission_org_submission_uq" ON "lead_submission" USING btree ("organization_id","submission_id");--> statement-breakpoint
CREATE INDEX "lead_submission_contact_idx" ON "lead_submission" USING btree ("contact_id");
