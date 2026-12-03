import { parseArgs } from 'node:util'
import { parseAddress, parseAddressList } from '../common/address.js'
import { FogClient } from './client.js'

function main(): void {
  const { values } = parseArgs({
    options: {
      gateways: { type: 'string' },
      anomaly: { type: 'string', default: '4100' },
    },
  })
  const gateways = parseAddressList(values.gateways ?? '')
  const anomaly = parseAddress(values.anomaly)
  if (!values.gateways || !gateways || !anomaly) {
    console.error('Uso: fog --gateways=<host:porta,...> [--anomaly=host:porta]')
    process.exitCode = 1
    return
  }
  const fog = new FogClient(anomaly)
  for (const gateway of gateways) fog.connectToGateway(gateway)
}

main()
