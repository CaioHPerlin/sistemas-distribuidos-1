import { parseArgs } from 'node:util'
import { parseAddress, parseAddressList } from '../common/address.js'
import { GatewayClient } from './client.js'
import { GatewayDatabase } from './database.js'
import { startGatewayServer } from './server.js'

function main(): void {
  const { values } = parseArgs({
    options: {
      average: { type: 'string' },
      plots: { type: 'string' },
      port: { type: 'string', default: '8080' },
      'window-ms': { type: 'string', default: '5000' },
      'publish-ms': { type: 'string', default: '5000' },
      'client-only': { type: 'boolean', default: false },
      'server-only': { type: 'boolean', default: false },
    },
  })
  const clientOnly = values['client-only']
  const serverOnly = values['server-only']
  const plots = parseAddressList(values.plots ?? '')
  const average = parseAddress(values.average ?? '')
  const port = Number(values.port)
  const windowMs = Number(values['window-ms'])
  const publishMs = Number(values['publish-ms'])
  if (
    !values.plots ||
    !plots ||
    (clientOnly && serverOnly) ||
    (!serverOnly && !average) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isInteger(windowMs) ||
    windowMs < 100 ||
    !Number.isInteger(publishMs) ||
    publishMs < 100
  ) {
    console.error(
      'Uso: gateway --plots=<host:porta,...> [--average=host:porta] [--port=8080] [--window-ms=5000] [--publish-ms=5000] [--client-only|--server-only]',
    )
    process.exitCode = 1
    return
  }

  const ports = plots
    .map((plot) => plot.port)
    .sort((a, b) => a - b)
    .join('-')
  const database = new GatewayDatabase(`data/gateway-${ports}.sqlite`)
  if (!clientOnly) startGatewayServer(port, database, publishMs)
  if (serverOnly || !average) return

  const client = new GatewayClient(database, average, windowMs, publishMs)
  for (const plot of plots) client.connectToPlot(plot)
}

main()
