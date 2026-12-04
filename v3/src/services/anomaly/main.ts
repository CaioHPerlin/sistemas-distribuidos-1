import { parseArgs } from 'node:util'
import { parseAddress } from '../../common/address.js'
import { LIMITS, type Limits } from './limits.js'
import { startAnomalyServer } from './server.js'

/**
 * Aplica `--max=temperature:0,wind:60` (ou `--min=...`) sobre os limites do código.
 * Devolve `false` se o texto for inválido.
 */
function applyOverrides(limits: Limits, bound: 'min' | 'max', text = ''): boolean {
  for (const item of text.split(',').filter(Boolean)) {
    const [metric, value] = item.split(':')
    const limit = Number(value)
    if (!metric || !value || !Number.isFinite(limit)) return false
    limits[metric] = { ...limits[metric], [bound]: limit }
  }
  return true
}

function main(): void {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '4100' },
      max: { type: 'string' },
      min: { type: 'string' },
      actuator: { type: 'string' },
    },
  })
  const port = Number(values.port)
  const limits: Limits = structuredClone(LIMITS)
  const actuator = values.actuator === undefined ? undefined : parseAddress(values.actuator)
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !applyOverrides(limits, 'max', values.max) ||
    !applyOverrides(limits, 'min', values.min) ||
    (values.actuator !== undefined && !actuator)
  ) {
    console.error(
      'Uso: anomaly [--port=4100] [--max=grandeza:valor,...] [--min=grandeza:valor,...] [--actuator=host:porta]',
    )
    process.exitCode = 1
    return
  }
  startAnomalyServer(port, limits, actuator)
}

main()
