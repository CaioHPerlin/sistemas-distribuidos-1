import type { KafkaClient, Producer } from '@kafkats/client'
import {
  ACTUATORS_TOPIC,
  AVERAGES_TOPIC,
  ensureTopics,
  retryForever,
  type ActuatorEvent,
  type AverageEvent,
} from '../common/kafka.js'

export class FogPublisher {
  private readonly producer: Producer

  constructor(
    private readonly client: KafkaClient,
    private readonly label: string,
  ) {
    this.producer = client.producer()
  }

  async start(): Promise<void> {
    await retryForever('Fog', 'Client', this.label, 'Kafka indisponível', () =>
      ensureTopics(this.client, [AVERAGES_TOPIC, ACTUATORS_TOPIC]),
    )
  }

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
    await this.producer.send(topic, { key, value: Buffer.from(JSON.stringify(event), 'utf8') })
  }
}
