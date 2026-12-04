import { parseArgs } from 'node:util'
import { startActuatorServer } from './server.js'

function main(): void {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '4200' },
    },
  })
  const port = Number(values.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Uso: actuator [--port=4200]')
    process.exitCode = 1
    return
  }
  startActuatorServer(port)
}

main()
