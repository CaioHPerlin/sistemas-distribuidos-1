/** Descrição de um sensor simulado: nome da grandeza, unidade e faixa de oscilação. */
export interface SensorSpec {
  metric: string
  unit: string
  min: number
  max: number
  step: number
}

/**
 * Sensores de cada talhão. Para uma nova grandeza, basta acrescentar uma linha:
 * gateway, serviço de médias, banco e FOG tratam qualquer `metric` sem alteração.
 */
export const SENSORS: SensorSpec[] = [
  { metric: 'temperature', unit: '°C', min: 10, max: 40, step: 0.5 },
  { metric: 'humidity', unit: '%', min: 20, max: 100, step: 1 },
  { metric: 'rainfall', unit: 'mm/h', min: 0, max: 50, step: 3 },
]

/** Valor simulado que oscila dentro da faixa do `SensorSpec`. */
export class Sensor {
  private value: number

  constructor(readonly spec: SensorSpec) {
    this.value = spec.min + Math.random() * (spec.max - spec.min)
  }

  read(): number {
    const { min, max, step } = this.spec
    this.value = Math.min(max, Math.max(min, this.value + (Math.random() * 2 - 1) * step))
    return Number(this.value.toFixed(2))
  }
}
