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

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      kafka: { type: 'string', default: '127.0.0.1:9092' },
      group: { type: 'string', default: 'cloud-ingest' },
    },
  })
  const brokers = parseBrokers(values.kafka)
  if (!brokers || !values.group) {
    console.error('Uso: ingest [--kafka=host:porta,...] [--group=cloud-ingest]')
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
        log(
          'Ingest',
          'Server',
          label,
          `Talhão ${event.plot_address} (${event.gateway}): ${event.metric} ${event.value}${event.unit}` +
            (event.anomalous ? ` ANOMALIA: ${event.reason}` : ''),
        )
      } else if (message.topic === ACTUATORS_TOPIC && isActuatorEvent(event)) {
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
