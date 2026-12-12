import type { KafkaClient, Producer } from '@kafkats/client'
import {
  ACTUATORS_TOPIC,
  AVERAGES_TOPIC,
  ensureTopics,
  retryForever,
  type ActuatorEvent,
  type AverageEvent,
} from '../common/kafka.js'
import { log } from '../common/logger.js'
import { DependencyStatus } from './status.js'

export class FogPublisher {
  private readonly producer: Producer
  private readonly status: DependencyStatus

  constructor(
    private readonly client: KafkaClient,
    private readonly label: string,
  ) {
    this.producer = client.producer()
    this.status = new DependencyStatus(
      label,
      'Kafka',
      'Os eventos seguintes não serão publicados até ele voltar.',
    )
  }

  async start(): Promise<void> {
    await retryForever('Fog', 'Client', this.label, 'Kafka indisponível', () =>
      ensureTopics(this.client, [AVERAGES_TOPIC, ACTUATORS_TOPIC]),
    )
    log('Fog', 'Client', this.label, `Kafka pronto (tópicos ${AVERAGES_TOPIC}, ${ACTUATORS_TOPIC})`)
  }

  /** Publica a média; uma falha é registrada (uma vez por queda) e o evento é descartado. */
  async publishAverage(event: AverageEvent): Promise<void> {
    await this.send(AVERAGES_TOPIC, event.plot_address, event)
  }

  async publishActuator(event: ActuatorEvent): Promise<void> {
    await this.send(ACTUATORS_TOPIC, event.plot_address, event)
  }

  async stop(): Promise<void> {
    await this.producer.disconnect()
    await this.client.disconnect()
  }

  private async send(
    topic: string,
    key: string,
    event: AverageEvent | ActuatorEvent,
  ): Promise<void> {
    try {
      await this.producer.send(topic, { key, value: Buffer.from(JSON.stringify(event), 'utf8') })
      this.status.succeeded()
    } catch (error) {
      this.status.failed(error)
    }
  }
}
