import type { KafkaClient, Producer } from '@kafkats/client'
import { AVERAGES_TOPIC, ensureTopic, retryForever, type AverageEvent } from '../common/kafka.js'

export class AveragePublisher {
  private readonly producer: Producer

  constructor(
    private readonly client: KafkaClient,
    private readonly label: string,
  ) {
    this.producer = client.producer()
  }

  async start(): Promise<void> {
    await retryForever('Fog', 'Client', this.label, 'Kafka indisponível', () =>
      ensureTopic(this.client, AVERAGES_TOPIC),
    )
  }

  async publish(event: AverageEvent): Promise<void> {
    await this.producer.send(AVERAGES_TOPIC, {
      key: event.plot_address,
      value: Buffer.from(JSON.stringify(event), 'utf8'),
    })
  }

  async stop(): Promise<void> {
    await this.producer.disconnect()
    await this.client.disconnect()
  }
}
