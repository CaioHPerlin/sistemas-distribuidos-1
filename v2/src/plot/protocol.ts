/** Valor medido por um sensor, com sua unidade. */
export interface Measurement {
  value: number
  unit: string
}

/**
 * Mensagem enviada pelo talhão ao gateway. As grandezas ficam num mapa
 * (`temperature`, `humidity`, ...), então uma grandeza nova não muda o contrato.
 */
export interface SensorReading {
  timestamp: string
  measurements: Record<string, Measurement>
}

export function isSensorReading(value: unknown): value is SensorReading {
  const reading = value as SensorReading | null
  return (
    typeof reading?.timestamp === 'string' &&
    typeof reading.measurements === 'object' &&
    reading.measurements !== null &&
    Object.values(reading.measurements).every(
      (m) => Number.isFinite(m?.value) && typeof m?.unit === 'string',
    )
  )
}
