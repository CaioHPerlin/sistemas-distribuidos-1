import * as grpc from '@grpc/grpc-js'
import { log, logError } from '../../common/logger.js'
import type { Limits } from './limits.js'
import { AnomalyService, type AnomalyServiceHandlers, type Input, type Output } from './service.js'

export function detect({ metric, value }: Input, limits: Limits): Output {
  const { min, max } = limits[metric] ?? {}
  if (max !== undefined && value > max)
    return { anomalous: true, reason: `${metric} acima de ${max}` }
  if (min !== undefined && value < min)
    return { anomalous: true, reason: `${metric} abaixo de ${min}` }
  return { anomalous: false, reason: '' }
}

export function startAnomalyServer(port: number, limits: Limits): void {
  const handlers: AnomalyServiceHandlers = {
    Check(call, callback) {
      const input = call.request
      if (!input.metric || !Number.isFinite(input.value)) {
        callback({ code: grpc.status.INVALID_ARGUMENT, message: 'grandeza ou valor inválido' })
        return
      }
      callback(null, detect(input, limits))
    },
  }

  const server = new grpc.Server()
  server.addService(AnomalyService.service, handlers)
  server.bindAsync(`0.0.0.0:${port}`, grpc.ServerCredentials.createInsecure(), (error) => {
    if (error) {
      logError('AnomalyService', 'Server', `0.0.0.0:${port}`, error)
      process.exitCode = 1
      return
    }
    log('AnomalyService', 'Server', `0.0.0.0:${port}`, 'Ouvindo')
  })
}
