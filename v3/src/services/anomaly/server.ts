import * as grpc from '@grpc/grpc-js'
import { formatAddress, type Address } from '../../common/address.js'
import { log, logError } from '../../common/logger.js'
import { ActuatorService, set, type ActuatorClient } from '../actuator/service.js'
import type { Limits } from './limits.js'
import { detect, nextDeviceState } from './rules.js'
import { AnomalyService, type AnomalyServiceHandlers } from './service.js'

export function startAnomalyServer(port: number, limits: Limits, actuatorAddress?: Address): void {
  const address = `0.0.0.0:${port}`
  const actuator: ActuatorClient | undefined = actuatorAddress
    ? new ActuatorService(formatAddress(actuatorAddress), grpc.credentials.createInsecure())
    : undefined
  // Estado conhecido de cada dispositivo. Chave: `<talhão>|<dispositivo>`.
  const devices = new Map<string, boolean>()

  /** Decide o estado do dispositivo da regra e, se preciso, comanda o atuador. */
  function react(plot: string, metric: string, value: number): string[] {
    const limit = limits[metric]
    if (!actuator || !limit?.device || !plot) return []
    const { device } = limit
    const key = `${plot}|${device}`
    const known = devices.get(key)
    const current = known ?? false
    const next = nextDeviceState(limit, value, current)
    // Na primeira média de um dispositivo, envia o estado mesmo sem mudança para
    // sincronizar o atuador (ex.: após reiniciar este serviço).
    if (known !== undefined && next === current) return []

    devices.set(key, next)
    // Não espera o atuador: a resposta à FOG não depende dele.
    set(actuator, { plot_address: plot, device, on: next }).catch((error) => {
      devices.delete(key) // tenta de novo na próxima média
      logError('AnomalyService', 'Client', formatAddress(actuatorAddress!), error)
    })
    if (next === current) return []
    const action = `${device}:${next ? 'on' : 'off'}`
    log('AnomalyService', 'Server', address, `Talhão ${plot}: ${action} (${metric} = ${value})`)
    return [action]
  }

  const handlers: AnomalyServiceHandlers = {
    Check(call, callback) {
      const { plot_address, metric, value } = call.request
      if (!metric || !Number.isFinite(value)) {
        callback({ code: grpc.status.INVALID_ARGUMENT, message: 'grandeza ou valor inválido' })
        return
      }
      const result = detect(metric, value, limits[metric])
      callback(null, { ...result, actions: react(plot_address, metric, value) })
    },
  }

  const server = new grpc.Server()
  server.addService(AnomalyService.service, handlers)
  server.bindAsync(address, grpc.ServerCredentials.createInsecure(), (error) => {
    if (error) {
      logError('AnomalyService', 'Server', address, error)
      process.exitCode = 1
      return
    }
    const mode = actuator ? `atuadores em ${formatAddress(actuatorAddress!)}` : 'sem atuadores'
    log('AnomalyService', 'Server', address, `Ouvindo (${mode})`)
  })
}
