import { createServer, type Socket } from 'node:net'
import { log, logError } from '../common/logger.js'
import { SENSORS, Sensor } from './sensors.js'
import type { SensorReading } from './protocol.js'

export function startPlotServer(port: number, intervalMs: number): void {
  const sensors = SENSORS.map((spec) => new Sensor(spec))
  let client: Socket | undefined

  const server = createServer((socket) => {
    if (client) {
      socket.end()
      return
    }

    client = socket
    socket.on('close', () => {
      client = undefined
    })
    socket.on('error', (error) => logError('Plot', 'Server', `0.0.0.0:${port}`, error))
  })

  server.on('error', (error) => {
    logError('Plot', 'Server', `0.0.0.0:${port}`, error)
    process.exitCode = 1
  })

  server.listen(port, () => {
    log('Plot', 'Server', `0.0.0.0:${port}`, 'Ouvindo')
    setInterval(() => {
      if (!client) return

      const reading: SensorReading = {
        timestamp: new Date().toISOString(),
        measurements: Object.fromEntries(
          sensors.map((sensor) => [
            sensor.spec.metric,
            { value: sensor.read(), unit: sensor.spec.unit },
          ]),
        ),
      }
      client.write(JSON.stringify(reading))
    }, intervalMs)
  })
}
