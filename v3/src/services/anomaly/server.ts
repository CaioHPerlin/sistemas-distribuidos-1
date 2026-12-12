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
  // O que cada regra pede ao seu dispositivo (ligado?). Chave: `<talhão>|<grandeza>`.
  const demands = new Map<string, boolean>()
  // Estado confirmado de cada dispositivo. Chave: `<talhão>|<dispositivo>`.
  const devices = new Map<string, boolean>()

  /** Várias grandezas podem usar o mesmo dispositivo: fica ligado se qualquer uma pedir. */
  function wanted(plot: string, device: string): boolean {
    return Object.entries(limits).some(
      ([metric, limit]) => limit.device === device && demands.get(`${plot}|${metric}`) === true,
    )
  }

  /**
   * Decide o estado do dispositivo da regra e, se preciso, comanda o atuador.
   * Espera a confirmação por até 1 s e devolve só as ações confirmadas.
   */
  async function react(plot: string, metric: string, value: number): Promise<string[]> {
    const limit = limits[metric]
    if (!actuator || !limit?.device || !plot) return []
    const { device } = limit
    const demandKey = `${plot}|${metric}`
    demands.set(demandKey, nextDeviceState(limit, value, demands.get(demandKey) ?? false))

    const key = `${plot}|${device}`
    const known = devices.get(key)
    const current = known ?? false
    const next = wanted(plot, device)
    // Na primeira média de um dispositivo, envia o estado mesmo sem mudança para
    // sincronizar o atuador (ex.: após reiniciar este serviço).
    if (known !== undefined && next === current) return []

    devices.set(key, next) // evita comandos repetidos enquanto aguarda a confirmação
    try {
      await set(actuator, { plot_address: plot, device, on: next }, 1_000)
    } catch (error) {
      devices.delete(key) // tenta de novo na próxima média
      logError('AnomalyService', 'Client', formatAddress(actuatorAddress!), error)
      return []
    }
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
      void react(plot_address, metric, value).then((actions) =>
        callback(null, { ...result, actions }),
      )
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
