import * as grpc from '@grpc/grpc-js'
import { loadProto } from '../../common/grpc.js'

export interface Input {
  plot_address: string
  metric: string
  value: number
}

export interface Output {
  anomalous: boolean
  reason: string
  /** Comandos enviados aos atuadores, ex.: `irrigation:on`. */
  actions: string[]
}

export interface AnomalyClient extends grpc.Client {
  Check(
    request: Input,
    options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, response?: Output) => void,
  ): grpc.ClientUnaryCall
}

export interface AnomalyServiceHandlers extends grpc.UntypedServiceImplementation {
  Check: grpc.handleUnaryCall<Input, Output>
}

interface AnomalyPackage {
  anomalies: {
    AnomalyService: {
      service: grpc.ServiceDefinition
      new (address: string, credentials: grpc.ChannelCredentials): AnomalyClient
    }
  }
}

export const AnomalyService = loadProto<AnomalyPackage>('anomalies.proto').anomalies.AnomalyService

export function check(client: AnomalyClient, input: Input): Promise<Output> {
  return new Promise((resolve, reject) => {
    client.Check(input, { deadline: Date.now() + 5_000 }, (error, response) => {
      if (error || !response) return reject(error ?? new Error('resposta vazia'))
      resolve(response)
    })
  })
}
