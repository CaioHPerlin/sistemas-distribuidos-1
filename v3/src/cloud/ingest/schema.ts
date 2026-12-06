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
  unique,
} from 'drizzle-orm/pg-core'

export const averages = pgTable(
  'averages',
  {
    id: serial('id').primaryKey(),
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
  (table) => [
    unique('averages_partition_offset_unique').on(table.kafkaPartition, table.kafkaOffset),
    index('averages_plot_calculated_idx').on(table.plotAddress, table.calculatedAt),
  ],
)

export const actuatorEvents = pgTable(
  'actuator_events',
  {
    id: serial('id').primaryKey(),
    kafkaPartition: integer('kafka_partition').notNull(),
    kafkaOffset: bigint('kafka_offset', { mode: 'number' }).notNull(),
    gateway: text('gateway').notNull(),
    plotAddress: text('plot_address').notNull(),
    action: text('action').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('actuator_events_partition_offset_unique').on(table.kafkaPartition, table.kafkaOffset),
    index('actuator_events_plot_occurred_idx').on(table.plotAddress, table.occurredAt),
  ],
)
