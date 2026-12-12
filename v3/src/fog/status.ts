import { log, logError } from '../common/logger.js'

/** Mensagem curta de um erro, sem o prefixo `Error:` nem a pilha. */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause =
    error.cause instanceof Error && !error.message.includes(error.cause.message)
      ? ` (${error.cause.message})`
      : ''
  return `${error.message}${cause}`
}

/**
 * Estado de uma dependência da FOG. Registra só as mudanças (caiu, voltou),
 * para que uma dependência fora do ar não gere uma linha de log a cada tentativa.
 */
export class DependencyStatus {
  private down = false
  private lost = 0

  /**
   * @param impact o que deixa de acontecer enquanto a dependência estiver fora do ar
   * @param lostLabel o que é contado em `failed` (ex.: `eventos não publicados`)
   */
  constructor(
    private readonly address: string,
    private readonly name: string,
    private readonly impact: string,
    private readonly lostLabel = 'falhas',
  ) {}

  /** @param lost quanto contar como perdido (0 para uma tentativa de conexão). */
  failed(error: unknown, lost = 1): void {
    this.lost += lost
    if (this.down) return
    this.down = true
    logError(
      'Fog',
      'Client',
      this.address,
      `${this.name} indisponível: ${describe(error)}. ${this.impact}`,
    )
  }

  succeeded(): void {
    if (!this.down) return
    log(
      'Fog',
      'Client',
      this.address,
      `${this.name} disponível novamente` +
        (this.lost > 0 ? ` (${this.lostLabel}: ${this.lost})` : ''),
    )
    this.down = false
    this.lost = 0
  }
}
