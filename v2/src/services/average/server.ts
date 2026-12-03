import * as grpc from '@grpc/grpc-js'
import { log, logError } from '../../common/logger.js'
import { AverageService, type AverageServiceHandlers } from './service.js'

function average(values: number[]): number {
  const mean = values.reduce((total, value) => total + value, 0) / values.length
  return Number(mean.toFixed(2))
}

const handlers: AverageServiceHandlers = {
  Calculate(call, callback) {
    const series = Object.entries(call.request.series).map(
      ([metric, samples]) => [metric, samples.values] as const,
    )
    const valid =
      series.length > 0 &&
      series.every(([, values]) => values.length > 0 && values.every(Number.isFinite))

    if (!valid) {
      callback({
        code: grpc.status.INVALID_ARGUMENT,
        message: 'series deve conter ao menos uma grandeza e cada uma, números finitos',
      })
      return
    }

    callback(null, {
      averages: Object.fromEntries(series.map(([metric, values]) => [metric, average(values)])),
    })
  },
}

export function startAverageServer(port: number): void {
  const server = new grpc.Server()
  server.addService(AverageService.service, handlers)
  server.bindAsync(`0.0.0.0:${port}`, grpc.ServerCredentials.createInsecure(), (error) => {
    if (error) {
      logError('AverageService', 'Server', `0.0.0.0:${port}`, error)
      process.exitCode = 1
      return
    }
    log('AverageService', 'Server', `0.0.0.0:${port}`, 'Ouvindo')
  })
}
