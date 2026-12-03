/** Faixa aceitável de uma grandeza. Fora dela, a média é anômala. */
export interface Limit {
  min?: number
  max?: number
}

/** Limites por grandeza (chave = `metric` dos sensores). */
export type Limits = Record<string, Limit>

/**
 * Limites padrão do serviço de anomalias. Para alertar sobre uma nova grandeza,
 * acrescente uma linha, ex.: `wind: { max: 60 }`. Grandeza sem limite nunca é anômala.
 * `--max` e `--min` na linha de comando sobrescrevem estes valores.
 */
export const LIMITS: Limits = {
  temperature: { max: 35 },
  humidity: { min: 30 },
  rainfall: { max: 40 },
}
