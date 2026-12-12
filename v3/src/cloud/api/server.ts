import cors from '@fastify/cors'
import Fastify, { type FastifyInstance } from 'fastify'
import { registerDashboard } from './dashboard.js'
import type { ApiDatabase } from './database.js'

export interface ApiServerOptions {
  corsOrigin?: string | undefined
}

class QueryValidationError extends Error {}

function parseBoundedInt(
  raw: string | undefined,
  name: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === '') return defaultValue
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new QueryValidationError(
      `Parâmetro '${name}' inválido: esperado inteiro entre ${min} e ${max}`,
    )
  }
  return parsed
}

function parseOptionalDate(raw: string | undefined, name: string): Date | undefined {
  if (raw === undefined || raw === '') return undefined
  const timestamp = Date.parse(raw)
  if (Number.isNaN(timestamp)) {
    throw new QueryValidationError(`Parâmetro '${name}' inválido: data ISO esperada`)
  }
  return new Date(timestamp)
}

function parseOptionalBoolean(raw: string | undefined, name: string): boolean | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'true') return true
  if (raw === 'false') return false
  throw new QueryValidationError(`Parâmetro '${name}' inválido: esperado 'true' ou 'false'`)
}

function parseOptionalOrder(raw: string | undefined): 'asc' | 'desc' {
  if (raw === undefined || raw === '') return 'desc'
  if (raw === 'asc' || raw === 'desc') return raw
  throw new QueryValidationError("Parâmetro 'order' inválido: esperado 'asc' ou 'desc'")
}

function parseOptionalState(raw: string | undefined): 'on' | 'off' | undefined {
  if (raw === undefined || raw === '') return undefined
  if (raw === 'on' || raw === 'off') return raw
  throw new QueryValidationError("Parâmetro 'state' inválido: esperado 'on' ou 'off'")
}

function optionalString(raw: string | undefined): string | undefined {
  return raw !== undefined && raw !== '' ? raw : undefined
}

interface AveragesQuery {
  plot?: string
  gateway?: string
  metric?: string
  anomalous?: string
  from?: string
  to?: string
  order?: string
  limit?: string
  offset?: string
}

interface ActuatorStatesQuery {
  plot?: string
  gateway?: string
}

interface ActuatorEventsQuery {
  plot?: string
  gateway?: string
  device?: string
  state?: string
  from?: string
  to?: string
  limit?: string
  offset?: string
}

export async function createApiServer(
  database: ApiDatabase,
  options: ApiServerOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false })
  const corsOrigin = options.corsOrigin ?? '*'
  await app.register(cors, {
    origin: corsOrigin === '*' ? true : corsOrigin.split(',').map((entry) => entry.trim()),
  })

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof QueryValidationError) {
      return reply.code(400).send({ error: error.message })
    }
    const message = error instanceof Error ? error.message : 'Erro interno do servidor'
    return reply.code(500).send({ error: message })
  })

  registerDashboard(app)

  app.get('/health', async (_request, reply) => {
    const timestamp = new Date().toISOString()
    try {
      await database.ping()
      return reply.code(200).send({
        status: 'ok',
        database: 'connected',
        timestamp,
      })
    } catch {
      return reply.code(503).send({
        status: 'error',
        database: 'disconnected',
        timestamp,
      })
    }
  })

  app.get('/api/summary', async () => {
    return database.getSummary()
  })

  app.get('/api/plots', async () => {
    return database.getPlots()
  })

  app.get<{ Params: { gateway: string; plotAddress: string } }>(
    '/api/plots/:gateway/:plotAddress',
    async (request, reply) => {
      const { gateway, plotAddress } = request.params
      const plot = await database.getPlot(gateway, plotAddress)
      if (!plot) {
        return reply
          .code(404)
          .send({ error: `Talhão '${plotAddress}' do gateway '${gateway}' não encontrado` })
      }
      return plot
    },
  )

  app.get<{ Querystring: AveragesQuery }>('/api/averages', async (request) => {
    const q = request.query
    return database.getAverages({
      plot: optionalString(q.plot),
      gateway: optionalString(q.gateway),
      metric: optionalString(q.metric),
      anomalous: parseOptionalBoolean(q.anomalous, 'anomalous'),
      from: parseOptionalDate(q.from, 'from'),
      to: parseOptionalDate(q.to, 'to'),
      order: parseOptionalOrder(q.order),
      limit: parseBoundedInt(q.limit, 'limit', 100, 1, 1000),
      offset: parseBoundedInt(q.offset, 'offset', 0, 0, 1_000_000),
    })
  })

  app.get<{ Querystring: Omit<AveragesQuery, 'anomalous'> }>('/api/anomalies', async (request) => {
    const q = request.query
    return database.getAnomalies({
      plot: optionalString(q.plot),
      gateway: optionalString(q.gateway),
      metric: optionalString(q.metric),
      from: parseOptionalDate(q.from, 'from'),
      to: parseOptionalDate(q.to, 'to'),
      order: parseOptionalOrder(q.order),
      limit: parseBoundedInt(q.limit, 'limit', 50, 1, 500),
      offset: parseBoundedInt(q.offset, 'offset', 0, 0, 1_000_000),
    })
  })

  app.get<{ Querystring: ActuatorStatesQuery }>('/api/actuators', async (request) => {
    const q = request.query
    return database.getActuatorStates({
      plot: optionalString(q.plot),
      gateway: optionalString(q.gateway),
    })
  })

  app.get<{ Querystring: ActuatorEventsQuery }>('/api/actuators/events', async (request) => {
    const q = request.query
    return database.getActuatorEvents({
      plot: optionalString(q.plot),
      gateway: optionalString(q.gateway),
      device: optionalString(q.device),
      state: parseOptionalState(q.state),
      from: parseOptionalDate(q.from, 'from'),
      to: parseOptionalDate(q.to, 'to'),
      limit: parseBoundedInt(q.limit, 'limit', 50, 1, 500),
      offset: parseBoundedInt(q.offset, 'offset', 0, 0, 1_000_000),
    })
  })

  return app
}
