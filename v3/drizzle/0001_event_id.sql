-- A deduplicação passa a usar um id criado pela FOG (event_id) em vez da posição
-- no Kafka, que se repete quando o broker é recriado (ver EventId em src/common/kafka.ts).
-- Linhas antigas recebem um id derivado da posição, que já era única entre elas.
ALTER TABLE "actuator_events" DROP CONSTRAINT "actuator_events_partition_offset_unique";--> statement-breakpoint
ALTER TABLE "averages" DROP CONSTRAINT "averages_partition_offset_unique";--> statement-breakpoint
ALTER TABLE "actuator_events" ADD COLUMN "event_id" text;--> statement-breakpoint
ALTER TABLE "averages" ADD COLUMN "event_id" text;--> statement-breakpoint
UPDATE "actuator_events" SET "event_id" = 'legacy-' || "kafka_partition" || '-' || "kafka_offset";--> statement-breakpoint
UPDATE "averages" SET "event_id" = 'legacy-' || "kafka_partition" || '-' || "kafka_offset";--> statement-breakpoint
ALTER TABLE "actuator_events" ALTER COLUMN "event_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "averages" ALTER COLUMN "event_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "actuator_events" ADD CONSTRAINT "actuator_events_event_id_unique" UNIQUE("event_id");--> statement-breakpoint
ALTER TABLE "averages" ADD CONSTRAINT "averages_event_id_unique" UNIQUE("event_id");
