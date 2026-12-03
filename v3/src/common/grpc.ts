import { fileURLToPath } from 'node:url'
import * as grpc from '@grpc/grpc-js'
import * as protoLoader from '@grpc/proto-loader'

// `fileURLToPath` converte a URL do módulo em caminho nativo do SO
// (C:\...\proto no Windows, /.../proto no Linux). `URL.pathname` geraria
// "/C:/..." no Windows e manteria espaços como "%20".
// Este arquivo fica em src/common (ou dist/common): ../../proto é sempre v2/proto.
const PROTO_DIR = fileURLToPath(new URL('../../proto/', import.meta.url))

/** Carrega um arquivo de `proto/` pelo nome, ex.: `loadProto('averages.proto')`. */
export function loadProto<T>(file: string): T {
  const definition = protoLoader.loadSync(file, {
    includeDirs: [PROTO_DIR],
    keepCase: true,
    defaults: true,
  })
  return grpc.loadPackageDefinition(definition) as unknown as T
}
