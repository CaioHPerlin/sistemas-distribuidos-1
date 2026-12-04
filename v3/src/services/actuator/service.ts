import * as grpc from '@grpc/grpc-js'
import { loadProto } from '../../common/grpc.js'

export interface Command {
  plot_address: string
  device: string
  on: boolean
}

export interface Ack {
  on: boolean
  changed: boolean
}

export interface ActuatorClient extends grpc.Client {
  Set(
    request: Command,
    options: grpc.CallOptions,
    callback: (error: grpc.ServiceError | null, response?: Ack) => void,
  ): grpc.ClientUnaryCall
}

export interface ActuatorServiceHandlers extends grpc.UntypedServiceImplementation {
  Set: grpc.handleUnaryCall<Command, Ack>
}

interface ActuatorPackage {
  actuators: {
    ActuatorService: {
      service: grpc.ServiceDefinition
      new (address: string, credentials: grpc.ChannelCredentials): ActuatorClient
    }
  }
}

export const ActuatorService =
  loadProto<ActuatorPackage>('actuators.proto').actuators.ActuatorService

export function set(client: ActuatorClient, command: Command, timeoutMs = 5_000): Promise<Ack> {
  return new Promise((resolve, reject) => {
    client.Set(command, { deadline: Date.now() + timeoutMs }, (error, response) => {
      if (error || !response) return reject(error ?? new Error('resposta vazia'))
      resolve(response)
    })
  })
}
