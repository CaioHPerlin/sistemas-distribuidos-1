import { parseArgs } from 'node:util'
import { retryForever } from '../../common/kafka.js'
import { log, logError } from '../../common/logger.js'
import { ApiDatabase } from './database.js'
import { createApiServer } from './server.js'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: process.env.PORT ?? '3000' },
      host: { type: 'string', default: process.env.HOST ?? '0.0.0.0' },
      'database-url': { type: 'string', default: process.env.DATABASE_URL ?? '' },
      'cors-origin': { type: 'string', default: process.env.CORS_ORIGIN ?? '*' },
    },
  })

  const port = Number(values.port)
  const host = values.host
  const databaseUrl = values['database-url']
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !databaseUrl) {
    console.error(
      'Uso: start:api [--port=3000] [--host=0.0.0.0] [--cors-origin=*] --database-url=postgres://...',
    )
    process.exit(1)
  }

  const label = `${host}:${port}`
  const database = new ApiDatabase(databaseUrl)

  await retryForever('Api', 'Client', 'postgres', 'Banco indisponível', async () => {
    await database.ping()
  })
  log('Api', 'Client', 'postgres', 'Conectado ao PostgreSQL')

  const server = await createApiServer(database, { corsOrigin: values['cors-origin'] })

  const shutdown = async (signal: string): Promise<void> => {
    log('Api', 'Server', label, `Encerrando (${signal})`)
    try {
      await server.close()
      await database.close()
    } catch (error) {
      logError('Api', 'Server', label, error)
    }
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))

  await server.listen({ host, port })
  log('Api', 'Server', label, `API REST disponível em http://${label}`)
}

void main()
