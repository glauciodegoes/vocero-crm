CREATE TABLE "webchat_session" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"identity" text NOT NULL,
	"contact_id" text,
	"conversation_id" text,
	"origin" text,
	"ip_hash" text,
	"source" jsonb,
	"consent" jsonb,
	"messages_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_seen_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL
);
--> statement-breakpoint
ALTER TABLE "webchat_session" ADD CONSTRAINT "webchat_session_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "webchat_session_token_uq" ON "webchat_session" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "webchat_session_identity_uq" ON "webchat_session" USING btree ("organization_id","identity");--> statement-breakpoint
CREATE INDEX "webchat_session_org_created_idx" ON "webchat_session" USING btree ("organization_id","created_at");
