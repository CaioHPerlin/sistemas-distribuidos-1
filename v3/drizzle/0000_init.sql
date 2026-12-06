CREATE TABLE "actuator_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"kafka_partition" integer NOT NULL,
	"kafka_offset" bigint NOT NULL,
	"gateway" text NOT NULL,
	"plot_address" text NOT NULL,
	"action" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actuator_events_partition_offset_unique" UNIQUE("kafka_partition","kafka_offset")
);
--> statement-breakpoint
CREATE TABLE "averages" (
	"id" serial PRIMARY KEY NOT NULL,
	"kafka_partition" integer NOT NULL,
	"kafka_offset" bigint NOT NULL,
	"gateway" text NOT NULL,
	"plot_address" text NOT NULL,
	"metric" text NOT NULL,
	"value" double precision NOT NULL,
	"unit" text NOT NULL,
	"sample_count" integer NOT NULL,
	"calculated_at" timestamp with time zone NOT NULL,
	"anomalous" boolean NOT NULL,
	"reason" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "averages_partition_offset_unique" UNIQUE("kafka_partition","kafka_offset")
);
--> statement-breakpoint
CREATE INDEX "actuator_events_plot_occurred_idx" ON "actuator_events" USING btree ("plot_address","occurred_at");--> statement-breakpoint
CREATE INDEX "averages_plot_calculated_idx" ON "averages" USING btree ("plot_address","calculated_at");