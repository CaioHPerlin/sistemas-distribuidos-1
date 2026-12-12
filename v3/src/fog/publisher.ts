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

/** Eventos guardados em memória enquanto o Kafka está fora do ar. */
const MAX_PENDING = 10_000

interface Pending {
  topic: string
  key: string
  event: AverageEvent | ActuatorEvent
}

/**
 * Publica no Kafka os eventos que a FOG gera. O Kafka é o caminho para a nuvem e
 * NUNCA pode bloquear a FOG: análise de anomalias e acionamento de atuadores são
 * operação local (edge/fog) e precisam continuar com o broker fora do ar.
 *
 * Por isso publicar só põe o evento numa fila em memória e retorna na hora; um laço
 * em segundo plano conecta ao Kafka e esvazia a fila, um evento por vez e na ordem
 * de chegada. Se o Kafka cair (ou ainda não tiver subido), o laço espera, reconecta
 * e recria os tópicos (um broker recriado volta sem eles), e só então continua.
 *
 * Por que fila, e não descartar: um acionamento só é publicado quando o estado muda.
 * Descartado, a nuvem nunca saberia que o atuador ligou. Isso acontecia na partida,
 * quando a FOG liga a ventilação antes de o broker terminar de subir.
 *
 * Limites aceitos neste projeto acadêmico: a fila guarda até MAX_PENDING eventos
 * (cheia, descarta o mais antigo e conta no log) e se perde se a FOG reiniciar.
 * Sem esses limites, ela teria de ir para disco (ex.: SQLite local).
 */
export class FogPublisher {
  private readonly producer: Producer
  private readonly status: DependencyStatus
  private readonly pending: Pending[] = []
  private ready = false
  private flushing = false

  constructor(
    private readonly client: KafkaClient,
    private readonly label: string,
  ) {
    this.producer = client.producer()
    this.status = new DependencyStatus(
      label,
      'Kafka',
      `A FOG segue analisando e acionando; os eventos aguardam numa fila em memória (até ${MAX_PENDING}).`,
      'eventos descartados por fila cheia',
    )
  }

  /** Começa a conectar em segundo plano. Retorna na hora. */
  start(): void {
    void this.flush()
  }

  publishAverage(event: AverageEvent): void {
    this.enqueue({ topic: AVERAGES_TOPIC, key: event.plot_address, event })
  }

  publishActuator(event: ActuatorEvent): void {
    this.enqueue({ topic: ACTUATORS_TOPIC, key: event.plot_address, event })
  }

  async stop(): Promise<void> {
    await this.producer.disconnect()
    await this.client.disconnect()
  }

  private enqueue(item: Pending): void {
    this.pending.push(item)
    if (this.pending.length > MAX_PENDING) {
      this.pending.shift()
      this.status.failed(new Error('fila cheia'))
    }
    void this.flush()
  }

  /** Único laço que fala com o Kafka: conecta quando preciso e esvazia a fila. */
  private async flush(): Promise<void> {
    if (this.flushing) return
    this.flushing = true
    try {
      for (;;) {
        if (!this.ready) await this.connect()
        const next = this.pending[0]
        if (!next) return
        try {
          const value = Buffer.from(JSON.stringify(next.event), 'utf8')
          await this.producer.send(next.topic, { key: next.key, value })
          this.pending.shift()
        } catch (error) {
          // O evento continua na fila; reconecta e tenta de novo.
          this.ready = false
          this.status.failed(error, 0)
          await sleep(2_000)
        }
      }
    } finally {
      this.flushing = false
    }
  }

  /** Tenta a cada 2 s até o broker responder e os tópicos existirem. */
  private async connect(): Promise<void> {
    for (;;) {
      try {
        await ensureTopics(this.client, [AVERAGES_TOPIC, ACTUATORS_TOPIC])
        break
      } catch (error) {
        this.status.failed(error, 0)
        await sleep(2_000)
      }
    }
    this.ready = true
    const backlog =
      this.pending.length > 0 ? `; enviando ${this.pending.length} eventos da fila` : ''
    log(
      'Fog',
      'Client',
      this.label,
      `Kafka pronto (tópicos ${AVERAGES_TOPIC}, ${ACTUATORS_TOPIC})${backlog}`,
    )
    this.status.succeeded()
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
