import { createConnection } from 'node:net'
import * as grpc from '@grpc/grpc-js'
import { formatAddress, type Address } from '../common/address.js'
import { log, logError } from '../common/logger.js'
import { AnomalyService, check, type AnomalyClient } from '../anomaly-service/service.js'
import type { AverageRecord } from '../gateway/database.js'
import type { AveragePublisher } from './publisher.js'

function isRecord(value: unknown): value is AverageRecord {
  const record = value as AverageRecord | null
  return (
    Number.isFinite(record?.id) &&
    typeof record?.plot_address === 'string' &&
    typeof record.metric === 'string' &&
    Number.isFinite(record.value)
  )
}

export class FogClient {
  private readonly anomaly: AnomalyClient

  constructor(
    anomalyAddress: Address,
    private readonly publisher: AveragePublisher,
  ) {
    this.anomaly = new AnomalyService(
      formatAddress(anomalyAddress),
      grpc.credentials.createInsecure(),
    )
  }

  connectToGateway(address: Address): void {
    const label = formatAddress(address)
    const socket = createConnection(address)
    let pending = ''
    socket.setEncoding('utf8')
    socket.on('connect', () => log('Fog', 'Client', label, 'Conectado ao gateway'))
    socket.on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) this.handleRecord(label, line)
    })
    socket.on('error', (error) => logError('Fog', 'Client', label, error))
    socket.on('close', () => {
      log('Fog', 'Client', label, 'Reconectando em 2 s')
      setTimeout(() => this.connectToGateway(address), 2_000)
    })
  }

  private handleRecord(gateway: string, line: string): void {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      value = undefined
    }
    if (!isRecord(value)) {
      logError('Fog', 'Client', gateway, 'Registro inválido')
      return
    }
    void this.analyze(gateway, value)
  }

  private async analyze(gateway: string, record: AverageRecord): Promise<void> {
    let result: Awaited<ReturnType<typeof check>>
    try {
      result = await check(this.anomaly, { metric: record.metric, value: record.value })
    } catch (error) {
      logError('Fog', 'Client', gateway, `Talhão ${record.plot_address}: ${error}`)
      return
    }

    if (result.anomalous) {
      log(
        'Fog',
        'Client',
        gateway,
        `Talhão ${record.plot_address}: ${result.reason} (média ${record.value}${record.unit})`,
      )
    }

    try {
      await this.publisher.publish({
        gateway,
        plot_address: record.plot_address,
        metric: record.metric,
        value: record.value,
        unit: record.unit,
        sample_count: record.sample_count,
        calculated_at: record.calculated_at,
        anomalous: result.anomalous,
        reason: result.anomalous ? result.reason : '',
      })
    } catch (error) {
      logError('Fog', 'Client', gateway, `Talhão ${record.plot_address}: falha ao publicar no Kafka: ${error}`)
    }
  }
}
