import type { Limit } from './limits.js'

/** Classifica uma média: anômala ou não, e por quê. */
export function detect(
  metric: string,
  value: number,
  limit: Limit = {},
): { anomalous: boolean; reason: string } {
  const { min, max } = limit
  if (max !== undefined && value > max)
    return { anomalous: true, reason: `${metric} acima de ${max}` }
  if (min !== undefined && value < min)
    return { anomalous: true, reason: `${metric} abaixo de ${min}` }
  return { anomalous: false, reason: '' }
}

/**
 * Estado que o dispositivo da regra deve ter após esta média.
 * Desligado, liga ao sair da faixa. Ligado, só desliga ao passar de `off`,
 * que nunca fica do lado errado do limite (ex.: `--max` menor que `off`).
 */
export function nextDeviceState(limit: Limit, value: number, on: boolean): boolean {
  const { min, max, off } = limit
  if (!on) return (min !== undefined && value < min) || (max !== undefined && value > max)
  if (min !== undefined && value < Math.max(off ?? min, min)) return true
  if (max !== undefined && value > Math.min(off ?? max, max)) return true
  return false
}
