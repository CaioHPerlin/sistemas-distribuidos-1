import { parseArgs } from 'node:util'
import { log, logError } from '../../common/logger.js'
import {
  ACTUATORS_TOPIC,
  AVERAGES_TOPIC,
  createKafka,
  ensureTopics,
  isActuatorEvent,
  isAverageEvent,
  parseBrokers,
  retryForever,
} from '../../common/kafka.js'
import { IngestDatabase } from './database.js'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      kafka: { type: 'string', default: '127.0.0.1:9092' },
      group: { type: 'string', default: 'cloud-ingest' },
      'database-url': { type: 'string', default: process.env.DATABASE_URL ?? '' },
    },
  })
  const brokers = parseBrokers(values.kafka)
  const databaseUrl = values['database-url']
  if (!brokers || !values.group || !databaseUrl) {
    console.error(
      'Uso: ingest --database-url=<postgres://usuario:senha@host:porta/banco> ' +
        '[--kafka=host:porta,...] [--group=cloud-ingest]\n' +
        'A URL também pode vir da variável de ambiente DATABASE_URL.',
    )
    process.exitCode = 1
    return
  }

  const label = values.group
  const database = new IngestDatabase(databaseUrl)
  const client = createKafka(brokers, `ingest-${label}`)
  const consumer = client.consumer({ groupId: values.group, autoOffsetReset: 'earliest' })

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      consumer.stop()
      void Promise.allSettled([client.disconnect(), database.close()]).finally(() =>
        process.exit(0),
      )
    })
  }

  await retryForever('Ingest', 'Client', 'postgres', 'Banco indisponível', () => database.migrate())
  log('Ingest', 'Client', 'postgres', 'Migrações aplicadas')

  /**
   * Grava um evento, repetindo a cada 2 s até conseguir; o offset só avança depois.
   * Limitação aceita neste projeto acadêmico: uma mensagem que nunca pode ser gravada
   * (erro do banco que não seja de conexão) trava a sua partição. Num sistema real, ela
   * iria, após algumas tentativas, para um tópico de mensagens com falha (dead letter).
   */
  const persist = (description: string, save: () => Promise<boolean>): Promise<boolean> => {
    let inserted = false
    return retryForever(
      'Ingest',
      'Client',
      'postgres',
      `Falha ao gravar ${description}`,
      async () => {
        inserted = await save()
      },
    ).then(() => inserted)
  }

  // Nenhum descarte é silencioso: duplicatas também aparecem no log.
  const duplicate = (eventId: string): void =>
    log('Ingest', 'Server', label, `Evento ${eventId} já gravado (reentrega do Kafka); ignorado`)

  log(
    'Ingest',
    'Server',
    label,
    `Assinando ${AVERAGES_TOPIC} e ${ACTUATORS_TOPIC} em ${brokers.join(',')}`,
  )

  await retryForever('Ingest', 'Server', label, 'Kafka indisponível', async () => {
    await ensureTopics(client, [AVERAGES_TOPIC, ACTUATORS_TOPIC])
    await consumer.runEach([AVERAGES_TOPIC, ACTUATORS_TOPIC], async (message) => {
      let event: unknown
      try {
        event = JSON.parse(message.value.toString('utf8'))
      } catch {
        event = undefined
      }

      if (message.topic === AVERAGES_TOPIC && isAverageEvent(event)) {
        const inserted = await persist(`média de ${event.plot_address}`, () =>
          database.saveAverage(message.partition, message.offset, event),
        )
        if (!inserted) {
          duplicate(event.event_id)
          return
        }
        log(
          'Ingest',
          'Server',
          label,
          `Talhão ${event.plot_address} (${event.gateway}): ${event.metric} ${event.value}${event.unit}` +
            (event.anomalous ? ` ANOMALIA: ${event.reason}` : ''),
        )
      } else if (message.topic === ACTUATORS_TOPIC && isActuatorEvent(event)) {
        const inserted = await persist(`acionamento de ${event.plot_address}`, () =>
          database.saveActuator(message.partition, message.offset, event),
        )
        if (!inserted) {
          duplicate(event.event_id)
          return
        }
        log(
          'Ingest',
          'Server',
          label,
          `Talhão ${event.plot_address} (${event.gateway}): atuador ${event.action}`,
        )
      } else {
        logError(
          'Ingest',
          'Server',
          label,
          `Mensagem inválida em ${message.topic} (partição ${message.partition}, offset ${message.offset})`,
        )
      }
    })
  })
}

void main()
