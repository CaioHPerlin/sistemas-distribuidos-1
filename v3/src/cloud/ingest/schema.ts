import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'

export const averages = pgTable(
  'averages',
  {
    id: serial('id').primaryKey(),
    // Chave de deduplicação: ver `EventId` em src/common/kafka.ts.
    eventId: text('event_id').notNull().unique(),
    // Posição no Kafka: só informativa (não é única entre recriações do broker).
    kafkaPartition: integer('kafka_partition').notNull(),
    kafkaOffset: bigint('kafka_offset', { mode: 'number' }).notNull(),
    gateway: text('gateway').notNull(),
    plotAddress: text('plot_address').notNull(),
    metric: text('metric').notNull(),
    value: doublePrecision('value').notNull(),
    unit: text('unit').notNull(),
    sampleCount: integer('sample_count').notNull(),
    calculatedAt: timestamp('calculated_at', { withTimezone: true }).notNull(),
    anomalous: boolean('anomalous').notNull(),
    reason: text('reason').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('averages_plot_calculated_idx').on(table.plotAddress, table.calculatedAt)],
)

export const actuatorEvents = pgTable(
  'actuator_events',
  {
    id: serial('id').primaryKey(),
    // Chave de deduplicação: ver `EventId` em src/common/kafka.ts.
    eventId: text('event_id').notNull().unique(),
    // Posição no Kafka: só informativa (não é única entre recriações do broker).
    kafkaPartition: integer('kafka_partition').notNull(),
    kafkaOffset: bigint('kafka_offset', { mode: 'number' }).notNull(),
    gateway: text('gateway').notNull(),
    plotAddress: text('plot_address').notNull(),
    action: text('action').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('actuator_events_plot_occurred_idx').on(table.plotAddress, table.occurredAt)],
)
