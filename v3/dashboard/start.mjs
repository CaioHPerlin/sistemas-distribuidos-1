import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const dashboardDir = path.dirname(fileURLToPath(import.meta.url))

function normalizeApiUrl(raw) {
  if (/^\d+$/.test(raw)) {
    return `http://127.0.0.1:${raw}`
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw
  }
  return `http://${raw}`
}

const { values } = parseArgs({
  options: {
    port: {
      type: 'string',
      default: process.env.PORT ?? process.env.npm_config_port ?? '4321',
    },
    host: {
      type: 'string',
      default: process.env.HOST ?? process.env.npm_config_host ?? '127.0.0.1',
    },
    api: {
      type: 'string',
      default: process.env.API_PROXY_TARGET ?? process.env.npm_config_api ?? 'http://127.0.0.1:3000',
    },
  },
})

const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Uso: start:dashboard [--port=4321] [--host=127.0.0.1] [--api=3000]')
  process.exit(1)
}

const astroBin = path.join(
  dashboardDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'astro.cmd' : 'astro',
)

if (!existsSync(astroBin)) {
  console.error(
    'Dependências do dashboard não encontradas. Execute `npm --prefix dashboard install` (ou `pnpm --dir dashboard install`) primeiro.',
  )
  process.exit(1)
}

const apiTarget = normalizeApiUrl(values.api)

const child = spawn(astroBin, ['dev', '--port', String(port), '--host', values.host], {
  cwd: dashboardDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    API_PROXY_TARGET: apiTarget,
  },
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal)
  })
}

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
