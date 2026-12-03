import { createConnection } from 'node:net'
import * as grpc from '@grpc/grpc-js'
import { formatAddress, type Address } from '../common/address.js'
import { log, logError } from '../common/logger.js'
import {
  AverageService,
  calculate,
  type AverageServiceClient,
  type Series,
} from '../services/average/service.js'
import { isSensorReading, type SensorReading } from '../plot/protocol.js'
import { GatewayDatabase, type MetricAverage } from './database.js'

interface TimedReading {
  at: number
  value: SensorReading
}

export class GatewayClient {
  private readonly readings = new Map<string, TimedReading[]>()
  private readonly service: AverageServiceClient

  constructor(
    private readonly database: GatewayDatabase,
    serviceAddress: Address,
    private readonly windowMs: number,
    publishMs: number,
  ) {
    this.service = new AverageService(
      formatAddress(serviceAddress),
      grpc.credentials.createInsecure(),
    )
    setInterval(() => void this.publish(), publishMs)
  }

  connectToPlot(address: Address): void {
    const label = formatAddress(address)
    const socket = createConnection(address)
    socket.on('connect', () => log('Gateway', 'Client', label, 'Conectado ao talhão'))
    socket.on('data', (data: Buffer) => {
      let value: unknown
      try {
        value = JSON.parse(data.toString('utf8'))
      } catch {
        value = undefined
      }
      if (!isSensorReading(value)) {
        logError('Gateway', 'Client', label, 'Leitura inválida')
        return
      }
      const readings = this.readings.get(label) ?? []
      readings.push({ at: Date.now(), value })
      this.readings.set(label, readings)
    })
    socket.on('error', (error) => logError('Gateway', 'Client', label, error))
    socket.on('close', () => {
      log('Gateway', 'Client', label, 'Reconectando em 2 s')
      setTimeout(() => this.connectToPlot(address), 2_000)
    })
  }

  private async publish(): Promise<void> {
    const cutoff = Date.now() - this.windowMs
    for (const [label, entries] of this.readings) {
      const recent = entries.filter((entry) => entry.at >= cutoff)
      this.readings.set(label, recent)
      if (recent.length === 0) continue

      // Agrupa as amostras por grandeza, seja qual for o conjunto enviado pelo talhão.
      const series: Series = {}
      const units: Record<string, string> = {}
      for (const { value: reading } of recent) {
        for (const [metric, { value, unit }] of Object.entries(reading.measurements)) {
          ;(series[metric] ??= []).push(value)
          units[metric] = unit
        }
      }

      try {
        const averages = await calculate(this.service, series)
        const rows: MetricAverage[] = Object.entries(averages).map(([metric, value]) => ({
          metric,
          value,
          unit: units[metric] ?? '',
          sample_count: series[metric]?.length ?? 0,
        }))
        for (const record of this.database.save(label, rows)) {
          const { id, metric, value, unit, sample_count } = record
          log(
            'Gateway',
            'Client',
            label,
            `Média #${id} gravada: ${metric} = ${value}${unit} (${sample_count} amostras)`,
          )
        }
      } catch (error) {
        logError('Gateway', 'Client', label, error)
      }
    }
  }
}
