import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { fileURLToPath } from 'node:url'
import { Pool } from 'pg'
import { logError } from '../../common/logger.js'
import type { ActuatorEvent, AverageEvent } from '../../common/kafka.js'
import { actuatorEvents, averages } from './schema.js'

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../../drizzle', import.meta.url))

export class IngestDatabase {
  private readonly pool: Pool
  private readonly db: NodePgDatabase

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString })
    this.pool.on('error', (error) => logError('Ingest', 'Client', 'postgres', error.message))
    this.db = drizzle(this.pool)
  }

  async migrate(): Promise<void> {
    await migrate(this.db, { migrationsFolder: MIGRATIONS_FOLDER })
  }

  /**
   * Grava a média. Devolve `false` se o `event_id` já existe, ou seja, se é uma
   * reentrega do Kafka (ex.: a ingestão caiu antes de confirmar o offset).
   */
  async saveAverage(partition: number, offset: bigint, event: AverageEvent): Promise<boolean> {
    const rows = await this.db
      .insert(averages)
      .values({
        eventId: event.event_id,
        kafkaPartition: partition,
        kafkaOffset: Number(offset),
        gateway: event.gateway,
        plotAddress: event.plot_address,
        metric: event.metric,
        value: event.value,
        unit: event.unit,
        sampleCount: event.sample_count,
        calculatedAt: new Date(event.calculated_at),
        anomalous: event.anomalous,
        reason: event.reason,
      })
      .onConflictDoNothing({ target: averages.eventId })
      .returning({ id: averages.id })
    return rows.length > 0
  }

  /** Grava o acionamento; `false` se o `event_id` já existe (reentrega). */
  async saveActuator(partition: number, offset: bigint, event: ActuatorEvent): Promise<boolean> {
    const rows = await this.db
      .insert(actuatorEvents)
      .values({
        eventId: event.event_id,
        kafkaPartition: partition,
        kafkaOffset: Number(offset),
        gateway: event.gateway,
        plotAddress: event.plot_address,
        action: event.action,
        occurredAt: new Date(event.occurred_at),
      })
      .onConflictDoNothing({ target: actuatorEvents.eventId })
      .returning({ id: actuatorEvents.id })
    return rows.length > 0
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
