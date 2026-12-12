// @ts-check
// Dashboard sem build nem dependências: a API serve este arquivo como está, e o
// `npm run build` só confere os tipos (dashboard/tsconfig.json).

/**
 * @typedef {{ id: number, gateway: string, plotAddress: string, metric: string, value: number,
 *   unit: string, sampleCount: number, calculatedAt: string, anomalous: boolean, reason: string }} Average
 * @typedef {{ id: number, gateway: string, plotAddress: string, device: string,
 *   state: 'on' | 'off', occurredAt: string }} ActuatorEvent
 * @typedef {{ gateway: string, plotAddress: string, device: string, state: 'on' | 'off',
 *   occurredAt: string }} ActuatorState
 * @typedef {{ gateway: string, plotAddress: string, latestMetrics: { metric: string }[],
 *   actuators: { device: string }[] }} Plot
 * @typedef {{ totalPlots: number, totalGateways: number, totalAverages: number,
 *   totalAnomalies: number, activeActuators: number }} Summary
 */

/**
 * @template T
 * @typedef {{ data: T[], total: number }} Page
 */

/** @typedef {{ text: string | number, numeric?: boolean }} Cell */

const PAGE_SIZE = 100
const REFRESH_MS = 5_000
const CHART_POINTS = 60

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
function byId(id, type) {
  const element = document.getElementById(id)
  if (!(element instanceof type)) throw new Error(`Elemento #${id} ausente`)
  return element
}

const plotSelect = byId('plot', HTMLSelectElement)
const metricSelect = byId('metric', HTMLSelectElement)
const deviceSelect = byId('device', HTMLSelectElement)
const anomalousOnly = byId('anomalous', HTMLInputElement)
const autoRefresh = byId('auto', HTMLInputElement)
const summary = byId('summary', HTMLElement)
const status = byId('status', HTMLElement)
const averagesTable = byId('averages-table', HTMLTableElement)
const statesTable = byId('states-table', HTMLTableElement)
const eventsTable = byId('events-table', HTMLTableElement)
const pageInfo = byId('page-info', HTMLElement)
const prev = byId('prev', HTMLButtonElement)
const next = byId('next', HTMLButtonElement)
const charts = byId('charts', HTMLDetailsElement)
const chartsBody = byId('charts-body', HTMLElement)

/** Aba aberta, guardada no endereço (`#medias` ou `#atuadores`). */
let tab = location.hash === '#atuadores' ? 'actuators' : 'averages'
let offset = 0
let optionsKey = ''
let busy = false

/**
 * @param {string} path
 * @param {Record<string, string | number>} [params] valores vazios são omitidos
 */
async function get(path, params = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== '') query.set(key, String(value))
  }
  const response = await fetch(`${path}?${query}`)
  if (!response.ok) {
    // Erros da API seguem { error: { code, message } } (src/cloud/api/errors.ts).
    const body = await response.json().catch(() => undefined)
    throw new Error(`${path}: ${body?.error?.message ?? `HTTP ${response.status}`}`)
  }
  return response.json()
}

/** Talhão escolhido. Um talhão é identificado por gateway + endereço. */
function selectedPlot() {
  const [gateway = '', plot = ''] = plotSelect.value ? plotSelect.value.split('|') : []
  return { gateway, plot }
}

/** @param {string} iso */
function time(iso) {
  return new Date(iso).toLocaleString('pt-BR')
}

/** @param {number} value */
function number(value) {
  return value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}

/**
 * @param {'th' | 'td'} tag
 * @param {Cell[]} cells
 * @param {string} [className]
 */
function row(tag, cells, className = '') {
  const tr = document.createElement('tr')
  tr.className = className
  for (const cell of cells) {
    const element = document.createElement(tag)
    element.textContent = String(cell.text)
    if (cell.numeric) element.className = 'num'
    tr.append(element)
  }
  return tr
}

/**
 * @param {HTMLTableElement} table
 * @param {Cell[]} columns
 * @param {{ cells: (string | number)[], className?: string }[]} rows
 */
function renderTable(table, columns, rows) {
  const thead = table.tHead ?? table.createTHead()
  const tbody = table.tBodies[0] ?? table.createTBody()
  thead.replaceChildren(row('th', columns))
  if (rows.length === 0) {
    const td = document.createElement('td')
    td.colSpan = columns.length
    td.className = 'empty'
    td.textContent = 'Nenhum registro.'
    const tr = document.createElement('tr')
    tr.append(td)
    tbody.replaceChildren(tr)
    return
  }
  tbody.replaceChildren(
    ...rows.map(({ cells, className }) =>
      row(
        'td',
        cells.map((text, index) => ({ text, numeric: columns[index]?.numeric ?? false })),
        className,
      ),
    ),
  )
}

/** @param {number} total */
function renderPager(total) {
  const last = Math.min(offset + PAGE_SIZE, total)
  pageInfo.textContent = total === 0 ? '' : `${offset + 1}–${last} de ${total}`
  prev.disabled = offset === 0
  next.disabled = last >= total
}

async function loadSummary() {
  /** @type {Summary} */
  const s = await get('/api/summary')
  summary.textContent =
    `${s.totalPlots} talhões em ${s.totalGateways} gateways · ${s.totalAverages} médias ` +
    `(${s.totalAnomalies} anômalas) · ${s.activeActuators} atuadores ligados`
}

/** Preenche os filtros de talhão, grandeza e dispositivo sem perder a escolha atual. */
async function loadOptions() {
  /** @type {Plot[]} */
  const plots = await get('/api/plots')
  const metrics = [...new Set(plots.flatMap((p) => p.latestMetrics.map((m) => m.metric)))].sort()
  const devices = [...new Set(plots.flatMap((p) => p.actuators.map((a) => a.device)))].sort()
  const key = JSON.stringify([plots.map((p) => [p.gateway, p.plotAddress]), metrics, devices])
  if (key === optionsKey) return
  optionsKey = key

  const plot = plotSelect.value
  const metric = metricSelect.value
  const device = deviceSelect.value
  /** @type {Map<string, HTMLOptGroupElement>} */
  const groups = new Map()
  for (const p of plots) {
    let group = groups.get(p.gateway)
    if (!group) {
      group = document.createElement('optgroup')
      group.label = `Gateway ${p.gateway}`
      groups.set(p.gateway, group)
    }
    group.append(new Option(p.plotAddress, `${p.gateway}|${p.plotAddress}`))
  }
  plotSelect.replaceChildren(new Option('Todos', ''), ...groups.values())
  metricSelect.replaceChildren(new Option('Todas', ''), ...metrics.map((m) => new Option(m, m)))
  deviceSelect.replaceChildren(new Option('Todos', ''), ...devices.map((d) => new Option(d, d)))
  plotSelect.value = plot
  metricSelect.value = metric
  deviceSelect.value = device
}

async function loadAverages() {
  const { gateway, plot } = selectedPlot()
  /** @type {Page<Average>} */
  const page = await get('/api/averages', {
    gateway,
    plot,
    metric: metricSelect.value,
    anomalous: anomalousOnly.checked ? 'true' : '',
    limit: PAGE_SIZE,
    offset,
  })
  renderTable(
    averagesTable,
    [
      { text: 'Horário' },
      { text: 'Gateway' },
      { text: 'Talhão' },
      { text: 'Grandeza' },
      { text: 'Valor', numeric: true },
      { text: 'Amostras', numeric: true },
      { text: 'Situação' },
    ],
    page.data.map((a) => ({
      cells: [
        time(a.calculatedAt),
        a.gateway,
        a.plotAddress,
        a.metric,
        `${number(a.value)} ${a.unit}`,
        a.sampleCount,
        a.anomalous ? a.reason : 'normal',
      ],
      className: a.anomalous ? 'anomalous' : '',
    })),
  )
  renderPager(page.total)
}

/** Estado atual de cada dispositivo e, abaixo, o histórico de ações (paginado). */
async function loadActuators() {
  const { gateway, plot } = selectedPlot()
  const device = deviceSelect.value
  /** @type {[ActuatorState[], Page<ActuatorEvent>]} */
  const [states, page] = await Promise.all([
    get('/api/actuators', { gateway, plot }),
    get('/api/actuators/events', { gateway, plot, device, limit: PAGE_SIZE, offset }),
  ])
  const columns = [{ text: 'Gateway' }, { text: 'Talhão' }, { text: 'Dispositivo' }]
  renderTable(
    statesTable,
    [...columns, { text: 'Estado' }, { text: 'Desde' }],
    states
      .filter((s) => !device || s.device === device)
      .map((s) => ({
        cells: [s.gateway, s.plotAddress, s.device, onOff(s.state), time(s.occurredAt)],
        className: s.state === 'on' ? 'on' : '',
      })),
  )
  renderTable(
    eventsTable,
    [{ text: 'Horário' }, ...columns, { text: 'Ação' }],
    page.data.map((e) => ({
      cells: [
        time(e.occurredAt),
        e.gateway,
        e.plotAddress,
        e.device,
        e.state === 'on' ? 'ligar' : 'desligar',
      ],
    })),
  )
  renderPager(page.total)
}

/** Mostra só os elementos da aba aberta (`data-tab`). */
function showTab() {
  for (const element of document.querySelectorAll('[data-tab]')) {
    if (!(element instanceof HTMLElement)) continue
    const own = element.dataset.tab === tab
    if (element instanceof HTMLAnchorElement) element.classList.toggle('active', own)
    else element.hidden = !own
  }
}

/** @param {'on' | 'off'} state */
function onOff(state) {
  return state === 'on' ? 'ligado' : 'desligado'
}

const SVG = 'http://www.w3.org/2000/svg'

/**
 * @param {string} tag
 * @param {Record<string, string | number>} attributes
 * @param {string} [text]
 */
function svg(tag, attributes, text) {
  const element = document.createElementNS(SVG, tag)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
  if (text !== undefined) element.textContent = text
  return element
}

/**
 * Gráfico de linha simples; pontos anômalos em vermelho.
 * @param {Average[]} points do mais antigo ao mais recente
 */
function lineChart(points) {
  const width = 600
  const height = 180
  const left = 48
  const right = width - 8
  const top = 10
  const bottom = height - 22
  const values = points.map((p) => p.value)
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    min -= 1
    max += 1
  }
  /** @param {number} i */
  const x = (i) => left + (points.length > 1 ? (i * (right - left)) / (points.length - 1) : 0)
  /** @param {number} v */
  const y = (v) => top + ((max - v) * (bottom - top)) / (max - min)

  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img' })
  const first = points[0]
  const last = points[points.length - 1]
  chart.append(
    svg('text', { x: 4, y: top + 8 }, number(max)),
    svg('text', { x: 4, y: bottom }, number(min)),
    svg('text', { x: left, y: height - 6 }, first ? time(first.calculatedAt) : ''),
    svg(
      'text',
      { x: right, y: height - 6, 'text-anchor': 'end' },
      last ? time(last.calculatedAt) : '',
    ),
    svg('polyline', { points: points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ') }),
  )
  points.forEach((p, i) => {
    if (p.anomalous) chart.append(svg('circle', { cx: x(i), cy: y(p.value), r: 3 }))
  })
  return chart
}

/** Um gráfico por grandeza do talhão escolhido. Só consulta a API com a seção aberta. */
async function loadCharts() {
  if (!charts.open || tab !== 'averages') return
  const { gateway, plot } = selectedPlot()
  if (!plot) {
    chartsBody.textContent = 'Escolha um talhão para ver os gráficos.'
    return
  }
  /** @type {Page<Average>} */
  const page = await get('/api/averages', {
    gateway,
    plot,
    metric: metricSelect.value,
    order: 'desc',
    limit: 1000,
  })
  /** @type {Map<string, Average[]>} */
  const series = new Map()
  for (const average of page.data) {
    const points = series.get(average.metric) ?? []
    if (points.length < CHART_POINTS) points.unshift(average)
    series.set(average.metric, points)
  }
  const figures = [...series.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([metric, points]) => {
      const figure = document.createElement('figure')
      const caption = document.createElement('figcaption')
      caption.textContent = `${metric} (${points[0]?.unit ?? ''}), últimas ${points.length} médias`
      figure.append(caption, lineChart(points))
      return figure
    })
  if (figures.length === 0) chartsBody.textContent = 'Sem médias para este talhão.'
  else chartsBody.replaceChildren(...figures)
}

async function refresh() {
  if (busy) return
  busy = true
  try {
    await Promise.all([loadSummary(), loadOptions()])
    if (tab === 'averages') await Promise.all([loadAverages(), loadCharts()])
    else await loadActuators()
    status.textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`
    status.className = ''
  } catch (error) {
    status.textContent = `Falha ao consultar a API: ${error instanceof Error ? error.message : error}`
    status.className = 'error'
  } finally {
    busy = false
  }
}

window.addEventListener('hashchange', () => {
  tab = location.hash === '#atuadores' ? 'actuators' : 'averages'
  offset = 0
  showTab()
  void refresh()
})
for (const control of [plotSelect, metricSelect, anomalousOnly, deviceSelect]) {
  control.addEventListener('change', () => {
    offset = 0
    void refresh()
  })
}
charts.addEventListener('toggle', () => void loadCharts())
prev.addEventListener('click', () => {
  offset = Math.max(0, offset - PAGE_SIZE)
  void refresh()
})
next.addEventListener('click', () => {
  offset += PAGE_SIZE
  void refresh()
})
setInterval(() => {
  if (autoRefresh.checked && !document.hidden) void refresh()
}, REFRESH_MS)

showTab()
void refresh()
