import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'

// dist/cloud/api/ -> v3/dashboard/ (arquivos estáticos, sem build)
const DASHBOARD_DIR = fileURLToPath(new URL('../../../dashboard/', import.meta.url))

const FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
}

/** Serve o dashboard web na raiz da API. */
export function registerDashboard(app: FastifyInstance): void {
  for (const [route, { file, type }] of Object.entries(FILES)) {
    app.get(route, async (_request, reply) =>
      reply.type(type).send(await readFile(DASHBOARD_DIR + file)),
    )
  }
}
