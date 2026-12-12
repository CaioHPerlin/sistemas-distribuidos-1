import { KafkaClient } from '@kafkats/client'
import { formatAddress, parseAddressList } from './address.js'
import { log, logError } from './logger.js'

export const AVERAGES_TOPIC = 'averages'
export const ACTUATORS_TOPIC = 'actuators'

/**
 * Todo evento leva um `event_id` (UUID) gerado pela FOG ao publicar. É ele, e não a
 * posição no Kafka (partição + offset), que a nuvem usa para descartar duplicatas.
 *
 * Por quê: o offset só é único enquanto o tópico existir. Se o broker for recriado
 * (ex.: `docker compose down` sem volume) e o PostgreSQL mantiver os dados, os offsets
 * recomeçam em 0 e colidem com linhas antigas. Com a posição como chave, a ingestão
 * tomava cada evento novo por uma reentrega e o descartava sem aviso. Um id criado
 * pelo produtor só se repete numa reentrega de verdade (mesma mensagem lida de novo).
 */
export interface EventId {
  event_id: string
}

export interface AverageEvent extends EventId {
  gateway: string
  plot_address: string
  metric: string
  value: number
  unit: string
  sample_count: number
  calculated_at: string
  anomalous: boolean
  reason: string
}

export interface ActuatorEvent extends EventId {
  gateway: string
  plot_address: string
  action: string
  occurred_at: string
}

export function isAverageEvent(value: unknown): value is AverageEvent {
  const event = value as AverageEvent | null
  return (
    typeof event?.event_id === 'string' &&
    event.event_id !== '' &&
    typeof event.gateway === 'string' &&
    typeof event.plot_address === 'string' &&
    typeof event.metric === 'string' &&
    Number.isFinite(event.value) &&
    typeof event.unit === 'string' &&
    Number.isFinite(event.sample_count) &&
    typeof event.calculated_at === 'string' &&
    !Number.isNaN(Date.parse(event.calculated_at)) &&
    typeof event.anomalous === 'boolean' &&
    typeof event.reason === 'string'
  )
}

export function isActuatorEvent(value: unknown): value is ActuatorEvent {
  const event = value as ActuatorEvent | null
  return (
    typeof event?.event_id === 'string' &&
    event.event_id !== '' &&
    typeof event.gateway === 'string' &&
    typeof event.plot_address === 'string' &&
    typeof event.action === 'string' &&
    typeof event.occurred_at === 'string' &&
    !Number.isNaN(Date.parse(event.occurred_at))
  )
}

export function parseBrokers(text: string): string[] | undefined {
  return parseAddressList(text)?.map(formatAddress)
}

export function createKafka(brokers: string[], clientId: string): KafkaClient {
  return new KafkaClient({ brokers, clientId, logLevel: 'silent' })
}

export async function ensureTopics(client: KafkaClient, topics: string[]): Promise<void> {
  await client.connect()
  await client.createTopics(
    topics.map((name) => ({ name, numPartitions: 3, replicationFactor: 1 })),
  )
}

export async function retryForever(
  module: string,
  role: 'Client' | 'Server',
  address: string,
  description: string,
  action: () => Promise<void>,
): Promise<void> {
  for (;;) {
    try {
      await action()
      return
    } catch (error) {
      const cause =
        error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : ''
      logError(
        module,
        role,
        address,
        `${description}: ${error instanceof Error ? error.message : error}${cause}`,
      )
      log(module, role, address, 'Nova tentativa em 2 s')
      await new Promise((resolve) => setTimeout(resolve, 2_000))
    }
  }
}
