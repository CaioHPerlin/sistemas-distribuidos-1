import { parseArgs } from 'node:util'
import { formatAddress, parseAddress, parseAddressList } from '../common/address.js'
import { createKafka, parseBrokers } from '../common/kafka.js'
import { log } from '../common/logger.js'
import { FogClient } from './client.js'
import { FogPublisher } from './publisher.js'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      gateways: { type: 'string' },
      anomaly: { type: 'string', default: '4100' },
      kafka: { type: 'string', default: '127.0.0.1:9092' },
    },
  })
  const gateways = parseAddressList(values.gateways ?? '')
  const anomaly = parseAddress(values.anomaly)
  const brokers = parseBrokers(values.kafka)
  if (!values.gateways || !gateways || !anomaly || !brokers) {
    console.error(
      'Uso: fog --gateways=<host:porta,...> [--anomaly=host:porta] [--kafka=host:porta,...]',
    )
    process.exitCode = 1
    return
  }

  log(
    'Fog',
    'Client',
    gateways.map(formatAddress).join(','),
    `Iniciando: anomalias em ${formatAddress(anomaly)}, Kafka em ${brokers.join(',')}`,
  )
  const publisher = new FogPublisher(createKafka(brokers, 'fog'), brokers.join(','))
  // Retorna na hora: a FOG não espera o Kafka (ver FogPublisher). Gateways, anomalias e
  // atuadores funcionam desde já; os eventos vão para a nuvem quando o broker responder.
  publisher.start()
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void publisher.stop().finally(() => process.exit(0)))
  }

  const fog = new FogClient(anomaly, publisher)
  for (const gateway of gateways) fog.connectToGateway(gateway)
}

void main()
