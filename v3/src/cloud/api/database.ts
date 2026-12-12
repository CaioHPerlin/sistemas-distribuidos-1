import { and, asc, count, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { logError } from '../../common/logger.js'
import { actuatorEvents, averages } from '../ingest/schema.js'

export interface SummaryData {
  totalPlots: number
  totalGateways: number
  totalAverages: number
  totalAnomalies: number
  totalActuatorEvents: number
  activeActuators: number
  lastUpdate: string | null
}

export interface LatestMetric {
  metric: string
  value: number
  unit: string
  sampleCount: number
  calculatedAt: string
  anomalous: boolean
  reason: string
}

export interface ActuatorState {
  gateway: string
  plotAddress: string
  device: string
  state: 'on' | 'off'
  action: string
  occurredAt: string
}

export interface PlotActuator {
  device: string
  state: 'on' | 'off'
  action: string
  occurredAt: string
}

export interface PlotSummary {
  gateway: string
  plotAddress: string
  lastSeen: string
  hasActiveAnomaly: boolean
  latestMetrics: LatestMetric[]
  actuators: PlotActuator[]
}

export interface AverageItem {
  id: number
  gateway: string
  plotAddress: string
  metric: string
  value: number
  unit: string
  sampleCount: number
  calculatedAt: string
  anomalous: boolean
  reason: string
  receivedAt: string
}

export interface ActuatorEventItem {
  id: number
  gateway: string
  plotAddress: string
  device: string
  state: 'on' | 'off'
  action: string
  occurredAt: string
  receivedAt: string
}

export interface PaginatedResult<T> {
  data: T[]
  total: number
  limit: number
  offset: number
}

export interface AveragesFilter {
  plot?: string | undefined
  gateway?: string | undefined
  metric?: string | undefined
  anomalous?: boolean | undefined
  from?: Date | undefined
  to?: Date | undefined
  order?: 'asc' | 'desc' | undefined
  limit: number
  offset: number
}

export interface ActuatorStateFilter {
  plot?: string | undefined
  gateway?: string | undefined
}

export interface ActuatorEventsFilter {
  plot?: string | undefined
  gateway?: string | undefined
  device?: string | undefined
  state?: 'on' | 'off' | undefined
  from?: Date | undefined
  to?: Date | undefined
  limit: number
  offset: number
}

function splitAction(action: string): { device: string; state: 'on' | 'off' } {
  const index = action.lastIndexOf(':')
  if (index === -1) return { device: action, state: 'off' }
  const device = action.slice(0, index)
  const rawState = action.slice(index + 1)
  return { device, state: rawState === 'on' ? 'on' : 'off' }
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export class ApiDatabase {
  private readonly pool: Pool
  private readonly db: NodePgDatabase

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString })
    this.pool.on('error', (error) => logError('Api', 'Client', 'postgres', error.message))
    this.db = drizzle(this.pool)
  }

  async ping(): Promise<boolean> {
    await this.pool.query('SELECT 1')
    return true
  }

  async getSummary(): Promise<SummaryData> {
    const [avgStatsResult, eventCountResult, activeActuatorsResult] = await Promise.all([
      this.pool.query<{
        total_plots: number
        total_gateways: number
        total_averages: number
        total_anomalies: number
        last_update: Date | string | null
      }>(`
        SELECT
          COUNT(DISTINCT (gateway, plot_address))::int AS total_plots,
          COUNT(DISTINCT gateway)::int AS total_gateways,
          COUNT(*)::int AS total_averages,
          COUNT(*) FILTER (WHERE anomalous)::int AS total_anomalies,
          MAX(calculated_at) AS last_update
        FROM averages
      `),
      this.pool.query<{ total_actuator_events: number }>(`
        SELECT COUNT(*)::int AS total_actuator_events FROM actuator_events
      `),
      this.pool.query<{ active_actuators: number }>(`
        SELECT COUNT(*)::int AS active_actuators
        FROM (
          SELECT DISTINCT ON (gateway, plot_address, split_part(action, ':', 1))
            action
          FROM actuator_events
          ORDER BY gateway, plot_address, split_part(action, ':', 1), occurred_at DESC, id DESC
        ) latest
        WHERE action LIKE '%:on'
      `),
    ])

    const avgStats = avgStatsResult.rows[0]
    const eventCount = eventCountResult.rows[0]
    const activeActuators = activeActuatorsResult.rows[0]

    return {
      totalPlots: avgStats?.total_plots ?? 0,
      totalGateways: avgStats?.total_gateways ?? 0,
      totalAverages: avgStats?.total_averages ?? 0,
      totalAnomalies: avgStats?.total_anomalies ?? 0,
      totalActuatorEvents: eventCount?.total_actuator_events ?? 0,
      activeActuators: activeActuators?.active_actuators ?? 0,
      lastUpdate: avgStats?.last_update ? toIsoString(avgStats.last_update) : null,
    }
  }

  /**
   * Um talhão é identificado pelo par (gateway, endereço): dois gateways podem
   * ter talhões no mesmo endereço (ex.: `127.0.0.1:5001` em máquinas diferentes).
   */
  async getPlots(only?: { gateway: string; plotAddress: string }): Promise<PlotSummary[]> {
    const params: unknown[] = only ? [only.gateway, only.plotAddress] : []
    const whereClause = only ? 'WHERE gateway = $1 AND plot_address = $2' : ''

    const [metricsResult, actuatorsResult] = await Promise.all([
      this.pool.query<{
        gateway: string
        plot_address: string
        metric: string
        value: number
        unit: string
        sample_count: number
        calculated_at: Date | string
        anomalous: boolean
        reason: string
      }>(
        `
        SELECT DISTINCT ON (gateway, plot_address, metric)
          gateway,
          plot_address,
          metric,
          value,
          unit,
          sample_count,
          calculated_at,
          anomalous,
          reason
        FROM averages
        ${whereClause}
        ORDER BY gateway, plot_address, metric, calculated_at DESC, id DESC
        `,
        params,
      ),
      this.pool.query<{
        gateway: string
        plot_address: string
        action: string
        occurred_at: Date | string
      }>(
        `
        SELECT DISTINCT ON (gateway, plot_address, split_part(action, ':', 1))
          gateway,
          plot_address,
          action,
          occurred_at
        FROM actuator_events
        ${whereClause}
        ORDER BY gateway, plot_address, split_part(action, ':', 1), occurred_at DESC, id DESC
        `,
        params,
      ),
    ])

    const plots = new Map<string, PlotSummary>()

    const getOrCreatePlot = (
      gateway: string,
      plotAddress: string,
      timestamp: string,
    ): PlotSummary => {
      const key = `${gateway}|${plotAddress}`
      let existing = plots.get(key)
      if (!existing) {
        existing = {
          gateway,
          plotAddress,
          lastSeen: timestamp,
          hasActiveAnomaly: false,
          latestMetrics: [],
          actuators: [],
        }
        plots.set(key, existing)
      } else if (Date.parse(timestamp) > Date.parse(existing.lastSeen)) {
        existing.lastSeen = timestamp
      }
      return existing
    }

    for (const row of metricsResult.rows) {
      const calculatedAt = toIsoString(row.calculated_at)
      const plot = getOrCreatePlot(row.gateway, row.plot_address, calculatedAt)
      if (row.anomalous) plot.hasActiveAnomaly = true
      plot.latestMetrics.push({
        metric: row.metric,
        value: row.value,
        unit: row.unit,
        sampleCount: row.sample_count,
        calculatedAt,
        anomalous: row.anomalous,
        reason: row.reason,
      })
    }

    for (const row of actuatorsResult.rows) {
      const occurredAt = toIsoString(row.occurred_at)
      const plot = getOrCreatePlot(row.gateway, row.plot_address, occurredAt)
      const { device, state } = splitAction(row.action)
      plot.actuators.push({
        device,
        state,
        action: row.action,
        occurredAt,
      })
    }

    const result = Array.from(plots.values())
    result.sort(
      (a, b) => a.gateway.localeCompare(b.gateway) || a.plotAddress.localeCompare(b.plotAddress),
    )
    for (const plot of result) {
      plot.latestMetrics.sort((a, b) => a.metric.localeCompare(b.metric))
      plot.actuators.sort((a, b) => a.device.localeCompare(b.device))
    }
    return result
  }

  async getPlot(gateway: string, plotAddress: string): Promise<PlotSummary | undefined> {
    const plots = await this.getPlots({ gateway, plotAddress })
    return plots[0]
  }

  async getAverages(filters: AveragesFilter): Promise<PaginatedResult<AverageItem>> {
    const conditions: SQL[] = []
    if (filters.plot) conditions.push(eq(averages.plotAddress, filters.plot))
    if (filters.gateway) conditions.push(eq(averages.gateway, filters.gateway))
    if (filters.metric) conditions.push(eq(averages.metric, filters.metric))
    if (filters.anomalous !== undefined) conditions.push(eq(averages.anomalous, filters.anomalous))
    if (filters.from) conditions.push(gte(averages.calculatedAt, filters.from))
    if (filters.to) conditions.push(lte(averages.calculatedAt, filters.to))

    const where = conditions.length > 0 ? and(...conditions) : undefined
    const orderExpr =
      filters.order === 'asc'
        ? [asc(averages.calculatedAt), asc(averages.id)]
        : [desc(averages.calculatedAt), desc(averages.id)]

    const [rows, totalRows] = await Promise.all([
      this.db
        .select()
        .from(averages)
        .where(where)
        .orderBy(...orderExpr)
        .limit(filters.limit)
        .offset(filters.offset),
      this.db.select({ total: count() }).from(averages).where(where),
    ])

    return {
      data: rows.map((row) => ({
        id: row.id,
        gateway: row.gateway,
        plotAddress: row.plotAddress,
        metric: row.metric,
        value: row.value,
        unit: row.unit,
        sampleCount: row.sampleCount,
        calculatedAt: toIsoString(row.calculatedAt),
        anomalous: row.anomalous,
        reason: row.reason,
        receivedAt: toIsoString(row.receivedAt),
      })),
      total: Number(totalRows[0]?.total ?? 0),
      limit: filters.limit,
      offset: filters.offset,
    }
  }

  async getAnomalies(
    filters: Omit<AveragesFilter, 'anomalous'>,
  ): Promise<PaginatedResult<AverageItem>> {
    return this.getAverages({ ...filters, anomalous: true })
  }

  async getActuatorStates(filters: ActuatorStateFilter): Promise<ActuatorState[]> {
    const conditions: string[] = []
    const params: unknown[] = []
    if (filters.plot) {
      params.push(filters.plot)
      conditions.push(`plot_address = $${params.length}`)
    }
    if (filters.gateway) {
      params.push(filters.gateway)
      conditions.push(`gateway = $${params.length}`)
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    const result = await this.pool.query<{
      gateway: string
      plot_address: string
      action: string
      occurred_at: Date | string
    }>(
      `
      SELECT DISTINCT ON (gateway, plot_address, split_part(action, ':', 1))
        gateway,
        plot_address,
        action,
        occurred_at
      FROM actuator_events
      ${whereClause}
      ORDER BY gateway, plot_address, split_part(action, ':', 1), occurred_at DESC, id DESC
      `,
      params,
    )

    return result.rows.map((row) => {
      const { device, state } = splitAction(row.action)
      return {
        gateway: row.gateway,
        plotAddress: row.plot_address,
        device,
        state,
        action: row.action,
        occurredAt: toIsoString(row.occurred_at),
      }
    })
  }

  async getActuatorEvents(
    filters: ActuatorEventsFilter,
  ): Promise<PaginatedResult<ActuatorEventItem>> {
    const conditions: SQL[] = []
    if (filters.plot) conditions.push(eq(actuatorEvents.plotAddress, filters.plot))
    if (filters.gateway) conditions.push(eq(actuatorEvents.gateway, filters.gateway))
    if (filters.device) {
      conditions.push(sql`split_part(${actuatorEvents.action}, ':', 1) = ${filters.device}`)
    }
    if (filters.state) {
      conditions.push(sql`split_part(${actuatorEvents.action}, ':', 2) = ${filters.state}`)
    }
    if (filters.from) conditions.push(gte(actuatorEvents.occurredAt, filters.from))
    if (filters.to) conditions.push(lte(actuatorEvents.occurredAt, filters.to))

    const where = conditions.length > 0 ? and(...conditions) : undefined

    const [rows, totalRows] = await Promise.all([
      this.db
        .select()
        .from(actuatorEvents)
        .where(where)
        .orderBy(desc(actuatorEvents.occurredAt), desc(actuatorEvents.id))
        .limit(filters.limit)
        .offset(filters.offset),
      this.db.select({ total: count() }).from(actuatorEvents).where(where),
    ])

    return {
      data: rows.map((row) => {
        const { device, state } = splitAction(row.action)
        return {
          id: row.id,
          gateway: row.gateway,
          plotAddress: row.plotAddress,
          device,
          state,
          action: row.action,
          occurredAt: toIsoString(row.occurredAt),
          receivedAt: toIsoString(row.receivedAt),
        }
      }),
      total: Number(totalRows[0]?.total ?? 0),
      limit: filters.limit,
      offset: filters.offset,
    }
  }

  async close(): Promise<void> {
    await this.pool.end()
  }
}
