/**
 * Contrato de erro da API: toda resposta 4xx/5xx tem exatamente este corpo.
 * `code` é estável e serve a programas; `message` é para pessoas.
 * Nenhuma mensagem interna (SQL, conexão, pilha) sai da API: erros inesperados
 * viram `internal_error` com texto genérico, e o detalhe fica só no log do servidor.
 */
export interface ErrorBody {
  error: {
    code: ErrorCode
    message: string
  }
}

export type ErrorCode =
  | 'invalid_query' // 400: parâmetro de consulta inválido
  | 'bad_request' // 400: requisição malformada
  | 'not_found' // 404: rota ou recurso inexistente
  | 'internal_error' // 500: falha inesperada (detalhe só no log)

/** Erro esperado, com status e código do contrato. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }

  toBody(): ErrorBody {
    return { error: { code: this.code, message: this.message } }
  }
}

export const invalidQuery = (message: string): ApiError =>
  new ApiError(400, 'invalid_query', message)
export const notFound = (message: string): ApiError => new ApiError(404, 'not_found', message)
