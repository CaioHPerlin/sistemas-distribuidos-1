/**
 * Regra de uma grandeza. Fora da faixa `min`..`max`, a média é anômala.
 * Com `device`, o serviço também liga esse dispositivo do talhão e o desliga
 * quando a média volta a `off` (histerese; padrão: o próprio limite violado).
 */
export interface Limit {
  min?: number
  max?: number
  device?: string
  off?: number
}

/** Regras por grandeza (chave = `metric` dos sensores). */
export type Limits = Record<string, Limit>

/**
 * Regras padrão do serviço de anomalias. Para alertar sobre uma nova grandeza,
 * acrescente uma linha, ex.: `wind: { max: 60 }`. Grandeza sem regra nunca é anômala.
 * Use um único limite (`min` ou `max`) nas regras com `device`. Várias regras podem
 * usar o mesmo `device`: ele fica ligado enquanto qualquer uma delas pedir.
 * `--max` e `--min` na linha de comando sobrescrevem só os limites.
 */
export const LIMITS: Limits = {
  temperature: { max: 35, device: 'ventilation', off: 32 },
  humidity: { min: 30, device: 'irrigation', off: 40 },
  rainfall: { max: 40 },
}
