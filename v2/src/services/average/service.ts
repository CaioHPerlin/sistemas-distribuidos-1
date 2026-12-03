import * as grpc from '@grpc/grpc-js'
import { loadProto } from '../../common/grpc.js'

/** Amostras por grandeza, ex.: `{ temperature: [21.3, 21.8], humidity: [60, 61] }`. */
export type Series = Record<string, number[]>
/** Média por grandeza, ex.: `{ temperature: 21.55, humidity: 60.5 }`. */
export type Averages = Record<string, number>

export interface WireRequest {
  series: Record<string, { values: number[] }>
}

export interface WireResponse {
  averages: Averages
}

export interface AverageServiceClient extends grpc.Client {
  Calculate(
    request: WireRequest,
    options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, response?: WireResponse) => void,
  ): grpc.ClientUnaryCall
}

export interface AverageServiceHandlers extends grpc.UntypedServiceImplementation {
  Calculate: grpc.handleUnaryCall<WireRequest, WireResponse>
}

interface AveragesPackage {
  averages: {
    AverageService: {
      service: grpc.ServiceDefinition
      new (address: string, credentials: grpc.ChannelCredentials): AverageServiceClient
    }
  }
}

export const AverageService = loadProto<AveragesPackage>('averages.proto').averages.AverageService

export function calculate(
  client: AverageServiceClient,
  series: Series,
  timeoutMs = 5_000,
): Promise<Averages> {
  const request: WireRequest = {
    series: Object.fromEntries(
      Object.entries(series).map(([metric, values]) => [metric, { values }]),
    ),
  }
  return new Promise((resolve, reject) => {
    client.Calculate(request, { deadline: Date.now() + timeoutMs }, (error, response) => {
      if (error || !response) return reject(error ?? new Error('resposta vazia'))
      resolve(response.averages)
    })
  })
}
