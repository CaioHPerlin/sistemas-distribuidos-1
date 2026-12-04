import { parseArgs } from 'node:util'
import { log, logError } from '../common/logger.js'
import {
  AVERAGES_TOPIC,
  createKafka,
  ensureTopic,
  isAverageEvent,
  parseBrokers,
  retryForever,
} from '../common/kafka.js'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      kafka: { type: 'string', default: '127.0.0.1:9092' },
      group: { type: 'string', default: 'cloud-ingest' },
    },
  })
  const brokers = parseBrokers(values.kafka)
  if (!brokers || !values.group) {
    console.error('Uso: cloud-ingest [--kafka=host:porta,...] [--group=cloud-ingest]')
    process.exitCode = 1
    return
  }

  const label = values.group
  const client = createKafka(brokers, `ingest-${label}`)
  const consumer = client.consumer({ groupId: values.group, autoOffsetReset: 'earliest' })

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      consumer.stop()
      void client.disconnect().finally(() => process.exit(0))
    })
  }

  log('CloudIngest', 'Server', label, `Assinando ${AVERAGES_TOPIC} em ${brokers.join(',')}`)

  await retryForever('CloudIngest', 'Server', label, 'Kafka indisponível', async () => {
    await ensureTopic(client, AVERAGES_TOPIC)
    await consumer.runEach(AVERAGES_TOPIC, async (message) => {
      let event: unknown
      try {
        event = JSON.parse(message.value.toString('utf8'))
      } catch {
        event = undefined
      }
      if (!isAverageEvent(event)) {
        logError(
          'CloudIngest',
          'Server',
          label,
          `Mensagem inválida (partição ${message.partition}, offset ${message.offset})`,
        )
        return
      }
      log(
        'CloudIngest',
        'Server',
        label,
        `Talhão ${event.plot_address} (${event.gateway}): ${event.metric} ${event.value}${event.unit}` +
          (event.anomalous ? ` ANOMALIA: ${event.reason}` : ''),
      )
    })
  })
}

void main()
