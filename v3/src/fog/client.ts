import { randomUUID } from 'node:crypto'
import { createConnection } from 'node:net'
import * as grpc from '@grpc/grpc-js'
import { formatAddress, type Address } from '../common/address.js'
import { log, logError } from '../common/logger.js'
import { AnomalyService, check, type AnomalyClient } from '../services/anomaly/service.js'
import type { AverageRecord } from '../gateway/database.js'
import type { FogPublisher } from './publisher.js'
import { DependencyStatus } from './status.js'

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
  private readonly anomalyStatus: DependencyStatus

  constructor(
    anomalyAddress: Address,
    private readonly publisher: FogPublisher,
  ) {
    const label = formatAddress(anomalyAddress)
    this.anomaly = new AnomalyService(label, grpc.credentials.createInsecure())
    this.anomalyStatus = new DependencyStatus(
      label,
      'Serviço de anomalias',
      'Médias recebidas não serão analisadas nem publicadas até ele voltar.',
      'médias não analisadas',
    )
  }

  connectToGateway(address: Address): void {
    const label = formatAddress(address)
    const status = new DependencyStatus(
      label,
      'Gateway',
      'Nova tentativa a cada 2 s.',
      'tentativas',
    )
    const connect = (): void => {
      const socket = createConnection(address)
      let connected = false
      let pending = ''
      socket.setEncoding('utf8')
      socket.on('connect', () => {
        connected = true
        status.succeeded()
        log('Fog', 'Client', label, 'Conectado ao gateway')
      })
      socket.on('data', (chunk: string) => {
        pending += chunk
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) this.handleRecord(label, line)
      })
      socket.on('error', (error) => {
        if (!connected) status.failed(error)
      })
      socket.on('close', () => {
        if (connected)
          logError('Fog', 'Client', label, 'Conexão com o gateway perdida; reconectando a cada 2 s')
        setTimeout(connect, 2_000)
      })
    }
    connect()
  }

  private handleRecord(gateway: string, line: string): void {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      value = undefined
    }
    if (!isRecord(value)) {
      logError('Fog', 'Client', gateway, `Registro inválido ignorado: ${line.slice(0, 120)}`)
      return
    }
    void this.analyze(gateway, value)
  }

  /**
   * Analisa uma média e registra uma linha com o resultado, por exemplo:
   * `Talhão 127.0.0.1:5002 · #14 humidity = 27.3% · ANOMALIA humidity abaixo de 30 · irrigation:on`
   */
  private async analyze(gateway: string, record: AverageRecord): Promise<void> {
    const plot = record.plot_address
    let result: Awaited<ReturnType<typeof check>>
    try {
      result = await check(this.anomaly, {
        plot_address: plot,
        metric: record.metric,
        value: record.value,
      })
      this.anomalyStatus.succeeded()
    } catch (error) {
      this.anomalyStatus.failed(error)
      return
    }

    const parts = [
      `Talhão ${plot}`,
      `#${record.id} ${record.metric} = ${record.value}${record.unit}`,
      result.anomalous ? `ANOMALIA ${result.reason}` : 'normal',
      ...result.actions,
    ]
    log('Fog', 'Client', gateway, parts.join(' · '))

    this.publish(gateway, record, result)
  }

  /** Enfileira os eventos para a nuvem; nunca espera o Kafka (ver FogPublisher). */
  private publish(
    gateway: string,
    record: AverageRecord,
    result: Awaited<ReturnType<typeof check>>,
  ): void {
    const plot = record.plot_address
    // event_id: chave de deduplicação na nuvem (ver EventId em src/common/kafka.ts).
    this.publisher.publishAverage({
      event_id: randomUUID(),
      gateway,
      plot_address: plot,
      metric: record.metric,
      value: record.value,
      unit: record.unit,
      sample_count: record.sample_count,
      calculated_at: record.calculated_at,
      anomalous: result.anomalous,
      reason: result.anomalous ? result.reason : '',
    })
    for (const action of result.actions) {
      this.publisher.publishActuator({
        event_id: randomUUID(),
        gateway,
        plot_address: plot,
        action,
        occurred_at: new Date().toISOString(),
      })
    }
  }
}
