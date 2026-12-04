import * as grpc from '@grpc/grpc-js'
import { log, logError } from '../../common/logger.js'
import { ActuatorService, type ActuatorServiceHandlers } from './service.js'

/**
 * Simula os dispositivos dos talhões. Cada dispositivo só sabe ligar e desligar;
 * a decisão de quando fazer isso pertence ao serviço de anomalias.
 */
export function startActuatorServer(port: number): void {
  const address = `0.0.0.0:${port}`
  // Chave: `<talhão>|<dispositivo>`; valor: ligado ou desligado.
  const devices = new Map<string, boolean>()

  const handlers: ActuatorServiceHandlers = {
    Set(call, callback) {
      const { plot_address, device, on } = call.request
      if (!plot_address || !device) {
        callback({ code: grpc.status.INVALID_ARGUMENT, message: 'talhão ou dispositivo ausente' })
        return
      }
      const key = `${plot_address}|${device}`
      const changed = (devices.get(key) ?? false) !== on
      devices.set(key, on)
      if (changed) {
        log(
          'ActuatorService',
          'Server',
          address,
          `Talhão ${plot_address}: ${device} ${on ? 'ligado' : 'desligado'}`,
        )
      }
      callback(null, { on, changed })
    },
  }

  const server = new grpc.Server()
  server.addService(ActuatorService.service, handlers)
  server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error) => {
    if (error) {
      logError('ActuatorService', 'Server', address, error)
      process.exitCode = 1
      return
    }
    log('ActuatorService', 'Server', address, 'Ouvindo')
  })
}
