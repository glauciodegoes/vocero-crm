-- Migracao aditiva: atividades comerciais independentes (nao altera lead_contact_uq nem lead_stage_event).
CREATE TABLE "commercial_activity" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "contact_id" text NOT NULL,
  "lead_id" text,
  "type" text NOT NULL,
  "submission_id" text,
  "source" text,
  "channel_label" text,
  "attribution" jsonb,
  "data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "occurred_at" timestamp DEFAULT now() NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "team_notified_at" timestamp,
  CONSTRAINT "commercial_activity_type_ck" CHECK ("type" in ('nova_solicitacao'))
);
--> statement-breakpoint
ALTER TABLE "commercial_activity" ADD CONSTRAINT "commercial_activity_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "commercial_activity" ADD CONSTRAINT "commercial_activity_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "commercial_activity" ADD CONSTRAINT "commercial_activity_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "commercial_activity_contact_idx" ON "commercial_activity" USING btree ("organization_id","contact_id","occurred_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "commercial_activity_submission_uq" ON "commercial_activity" USING btree ("organization_id","submission_id") WHERE "commercial_activity"."submission_id" is not null;
