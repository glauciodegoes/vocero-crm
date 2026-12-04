-- Migracao aditiva 0037: ciclos comerciais (oportunidade com identidade persistente).
-- Nao apaga nem altera linhas existentes. Atividades anteriores ficam com cycle_id NULL (historico).
CREATE TABLE "commercial_cycle" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "contact_id" text NOT NULL,
  "opened_at" timestamp DEFAULT now() NOT NULL,
  "closed_at" timestamp,
  "close_reason" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "commercial_cycle_close_ck" CHECK ("closed_at" is null or "closed_at" >= "opened_at")
);
--> statement-breakpoint
ALTER TABLE "commercial_cycle" ADD CONSTRAINT "commercial_cycle_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "commercial_cycle" ADD CONSTRAINT "commercial_cycle_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "commercial_cycle_open_uq" ON "commercial_cycle" USING btree ("organization_id","contact_id") WHERE "commercial_cycle"."closed_at" is null;
--> statement-breakpoint
CREATE INDEX "commercial_cycle_contact_idx" ON "commercial_cycle" USING btree ("organization_id","contact_id","opened_at");
--> statement-breakpoint
ALTER TABLE "commercial_activity" ADD COLUMN "cycle_id" text;
--> statement-breakpoint
ALTER TABLE "commercial_activity" ADD CONSTRAINT "commercial_activity_cycle_id_commercial_cycle_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."commercial_cycle"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "commercial_activity_cycle_idx" ON "commercial_activity" USING btree ("cycle_id");
