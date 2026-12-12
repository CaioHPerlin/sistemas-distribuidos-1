import { log, logError } from '../common/logger.js'

/** Mensagem curta de um erro, sem o prefixo `Error:` nem a pilha. */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause instanceof Error ? ` (${error.cause.message})` : ''
  return `${error.message}${cause}`
}

/**
 * Estado de uma dependência da FOG. Registra só as mudanças (caiu, voltou),
 * para que uma dependência fora do ar não gere uma linha de log a cada tentativa.
 */
export class DependencyStatus {
  private down = false
  private missed = 0

  constructor(
    private readonly address: string,
    private readonly name: string,
    private readonly impact: string,
  ) {}

  failed(error: unknown): void {
    this.missed++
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
      `${this.name} disponível novamente (${this.missed} falhas no período)`,
    )
    this.down = false
    this.missed = 0
  }
}
