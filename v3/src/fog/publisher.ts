import type { KafkaClient, Producer } from '@kafkats/client'
import {
  ACTUATORS_TOPIC,
  AVERAGES_TOPIC,
  ensureTopics,
  type ActuatorEvent,
  type AverageEvent,
} from '../common/kafka.js'
import { log } from '../common/logger.js'
import { DependencyStatus } from './status.js'

/**
 * Publica no Kafka os eventos que a FOG gera. O Kafka é o caminho para a nuvem e
 * NUNCA pode bloquear a FOG: análise de anomalias e acionamento de atuadores são
 * operação local (edge/fog) e precisam continuar com o broker fora do ar.
 *
 * Por isso `start()` roda em segundo plano (main.ts não o aguarda) e, enquanto o
 * Kafka não estiver pronto ou cair, cada evento é descartado e contado, sem fila:
 * a nuvem perde esse trecho do histórico, mas a fazenda segue funcionando.
 * Guardar os eventos (ex.: num SQLite local) até o Kafka voltar evitaria a perda,
 * à custa de mais complexidade do que este projeto acadêmico precisa.
 */
export class FogPublisher {
  private readonly producer: Producer
  private readonly status: DependencyStatus
  private ready = false

  constructor(
    private readonly client: KafkaClient,
    private readonly label: string,
  ) {
    this.producer = client.producer()
    this.status = new DependencyStatus(
      label,
      'Kafka',
      'A FOG segue analisando e acionando; os eventos são descartados até ele voltar.',
      'eventos não publicados',
    )
  }

  /** Conecta e cria os tópicos, tentando a cada 2 s. Não deve ser aguardado. */
  async start(): Promise<void> {
    for (;;) {
      try {
        await ensureTopics(this.client, [AVERAGES_TOPIC, ACTUATORS_TOPIC])
        break
      } catch (error) {
        this.status.failed(error, 0)
        await new Promise((resolve) => setTimeout(resolve, 2_000))
      }
    }
    this.ready = true
    this.status.succeeded()
    log('Fog', 'Client', this.label, `Kafka pronto (tópicos ${AVERAGES_TOPIC}, ${ACTUATORS_TOPIC})`)
  }

  /** Publica a média; se o Kafka não estiver disponível, o evento é descartado e contado. */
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
    if (!this.ready) {
      this.status.failed(new Error('conexão inicial ainda não estabelecida'))
      return
    }
    try {
      await this.producer.send(topic, { key, value: Buffer.from(JSON.stringify(event), 'utf8') })
      this.status.succeeded()
    } catch (error) {
      this.status.failed(error)
    }
  }
}
