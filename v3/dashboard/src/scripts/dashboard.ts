import Chart from 'chart.js/auto'

interface SummaryData {
  totalPlots: number
  totalGateways: number
  totalAverages: number
  totalAnomalies: number
  totalActuatorEvents: number
  activeActuators: number
  lastUpdate: string | null
}

interface LatestMetric {
  metric: string
  value: number
  unit: string
  sampleCount: number
  calculatedAt: string
  anomalous: boolean
  reason: string
}

interface PlotActuator {
  device: string
  state: 'on' | 'off'
  action: string
  occurredAt: string
}

interface PlotSummary {
  gateway: string
  plotAddress: string
  lastSeen: string
  hasActiveAnomaly: boolean
  latestMetrics: LatestMetric[]
  actuators: PlotActuator[]
}

interface AverageItem {
  id: number
  gateway: string
  plotAddress: string
  metric: string
  value: number
  unit: string
  sampleCount: number
  calculatedAt: string
  anomalous: boolean
  reason: string
}

interface ActuatorEventItem {
  id: number
  gateway: string
  plotAddress: string
  device: string
  state: 'on' | 'off'
  action: string
  occurredAt: string
}

interface PaginatedResponse<T> {
  data: T[]
  total: number
  limit: number
  offset: number
}

const API_BASE = (import.meta.env.PUBLIC_API_URL ?? '').replace(/\/+$/, '')

const METRIC_LABELS: Record<string, string> = {
  temperature: 'Temperatura',
  humidity: 'Umidade',
  rainfall: 'Chuva',
  wind: 'Vento',
}

const DEVICE_LABELS: Record<string, string> = {
  ventilation: 'Ventilação',
  irrigation: 'Irrigação',
  windbreak: 'Quebra-vento',
}

function metricLabel(metric: string): string {
  return METRIC_LABELS[metric] ?? metric
}

function deviceLabel(device: string): string {
  return DEVICE_LABELS[device] ?? device
}

function formatTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2)
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`)
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} em ${path}`)
  }
  return (await response.json()) as T
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function initDashboard(): void {
  const statusPill = document.getElementById('api-status')
  const statusText = document.getElementById('api-status-text')
  const lastUpdatedEl = document.getElementById('last-updated')
  const errorBanner = document.getElementById('error-banner')
  const refreshSelect = document.getElementById('refresh-interval') as HTMLSelectElement | null
  const refreshButton = document.getElementById('refresh-now') as HTMLButtonElement | null

  const kpiPlots = document.getElementById('kpi-plots')
  const kpiGateways = document.getElementById('kpi-gateways')
  const kpiAnomalies = document.getElementById('kpi-anomalies')
  const kpiActuators = document.getElementById('kpi-actuators')
  const kpiActuatorEvents = document.getElementById('kpi-actuator-events')
  const kpiAverages = document.getElementById('kpi-averages')
  const kpiLastData = document.getElementById('kpi-last-data')

  const gatewayFilter = document.getElementById('gateway-filter') as HTMLSelectElement | null
  const plotsGrid = document.getElementById('plots-grid')

  const chartPlotSelect = document.getElementById('chart-plot') as HTMLSelectElement | null
  const chartMetricSelect = document.getElementById('chart-metric') as HTMLSelectElement | null
  const chartLimitSelect = document.getElementById('chart-limit') as HTMLSelectElement | null
  const chartCanvas = document.getElementById('averages-chart') as HTMLCanvasElement | null

  const scopeFilterToggle = document.getElementById('filter-history-by-plot') as HTMLInputElement | null
  const anomaliesBody = document.getElementById('anomalies-body')
  const actuatorsBody = document.getElementById('actuators-body')

  let allPlots: PlotSummary[] = []
  let selectedGateway = ''
  let selectedPlot = ''
  let selectedMetric = ''
  let chartLimit = 60
  let refreshTimer: number | undefined
  let chart: Chart<'line', number[], string> | undefined

  function setStatus(online: boolean, message?: string): void {
    if (!statusPill || !statusText) return
    statusPill.classList.toggle('online', online)
    statusPill.classList.toggle('offline', !online)
    statusText.textContent = online ? 'API Online' : (message ?? 'API Offline')
  }

  function showError(message: string | null): void {
    if (!errorBanner) return
    if (!message) {
      errorBanner.classList.remove('visible')
      errorBanner.textContent = ''
    } else {
      errorBanner.textContent = message
      errorBanner.classList.add('visible')
    }
  }

  function renderSummary(summary: SummaryData): void {
    if (kpiPlots) kpiPlots.textContent = String(summary.totalPlots)
    if (kpiGateways) {
      kpiGateways.textContent = `${summary.totalGateways} ${summary.totalGateways === 1 ? 'gateway ativo' : 'gateways ativos'}`
    }
    if (kpiAnomalies) {
      kpiAnomalies.textContent = String(summary.totalAnomalies)
      kpiAnomalies.classList.toggle('alert', summary.totalAnomalies > 0)
    }
    if (kpiActuators) {
      kpiActuators.textContent = String(summary.activeActuators)
      kpiActuators.classList.toggle('active', summary.activeActuators > 0)
    }
    if (kpiActuatorEvents) {
      kpiActuatorEvents.textContent = `${summary.totalActuatorEvents} acionamentos registrados`
    }
    if (kpiAverages) kpiAverages.textContent = String(summary.totalAverages)
    if (kpiLastData) kpiLastData.textContent = `Última média: ${formatDateTime(summary.lastUpdate)}`
  }

  function syncSelectOptions(
    select: HTMLSelectElement | null,
    options: Array<{ value: string; label: string }>,
    currentValue: string,
    includeEmpty?: string,
  ): string {
    if (!select) return currentValue
    const previous = currentValue
    select.innerHTML = ''
    if (includeEmpty !== undefined) {
      const opt = el('option')
      opt.value = ''
      opt.textContent = includeEmpty
      select.appendChild(opt)
    }
    for (const item of options) {
      const opt = el('option')
      opt.value = item.value
      opt.textContent = item.label
      select.appendChild(opt)
    }
    const exists = options.some((o) => o.value === previous) || (includeEmpty !== undefined && previous === '')
    const resolved = exists ? previous : (options[0]?.value ?? '')
    select.value = resolved
    return resolved
  }

  function renderPlots(): void {
    if (!plotsGrid) return
    const gateways = Array.from(new Set(allPlots.map((p) => p.gateway))).sort()
    selectedGateway = syncSelectOptions(
      gatewayFilter,
      gateways.map((gw) => ({ value: gw, label: gw })),
      selectedGateway,
      'Todos os gateways',
    )

    const filteredPlots = selectedGateway
      ? allPlots.filter((p) => p.gateway === selectedGateway)
      : allPlots

    selectedPlot = syncSelectOptions(
      chartPlotSelect,
      filteredPlots.map((p) => ({
        value: p.plotAddress,
        label: `${p.plotAddress} (${p.gateway})`,
      })),
      selectedPlot,
    )

    const currentPlotObj = filteredPlots.find((p) => p.plotAddress === selectedPlot)
    const availableMetrics = Array.from(
      new Set(
        (currentPlotObj ? [currentPlotObj] : filteredPlots).flatMap((p) =>
          p.latestMetrics.map((m) => m.metric),
        ),
      ),
    ).sort()

    selectedMetric = syncSelectOptions(
      chartMetricSelect,
      availableMetrics.map((m) => ({ value: m, label: metricLabel(m) })),
      selectedMetric,
    )

    plotsGrid.innerHTML = ''
    if (filteredPlots.length === 0) {
      plotsGrid.appendChild(
        el('div', 'empty-state', 'Nenhum talhão encontrado até o momento. Aguardando leituras...'),
      )
      return
    }

    for (const plot of filteredPlots) {
      const card = el(
        'article',
        `plot-card${plot.hasActiveAnomaly ? ' has-anomaly' : ''}${plot.plotAddress === selectedPlot ? ' selected' : ''}`,
      )
      card.addEventListener('click', () => {
        selectedPlot = plot.plotAddress
        void refreshAll()
      })

      const top = el('div', 'plot-top')
      const identity = el('div')
      identity.appendChild(el('div', 'plot-name', plot.plotAddress))
      identity.appendChild(
        el('div', 'plot-gateway', `Gateway ${plot.gateway} · ${formatTime(plot.lastSeen)}`),
      )
      top.appendChild(identity)
      top.appendChild(
        el(
          'span',
          `badge ${plot.hasActiveAnomaly ? 'badge-danger' : 'badge-ok'}`,
          plot.hasActiveAnomaly ? 'Anomalia' : 'Normal',
        ),
      )
      card.appendChild(top)

      const metricsList = el('div', 'metrics-list')
      if (plot.latestMetrics.length === 0) {
        metricsList.appendChild(el('div', 'meta-text', 'Sem métricas registradas'))
      } else {
        for (const m of plot.latestMetrics) {
          const row = el('div', `metric-row${m.anomalous ? ' anomalous' : ''}`)
          if (m.anomalous && m.reason) row.title = m.reason
          row.appendChild(el('span', 'metric-label', metricLabel(m.metric)))
          row.appendChild(el('span', 'metric-value', `${formatNumber(m.value)} ${m.unit}`))
          metricsList.appendChild(row)
        }
      }
      card.appendChild(metricsList)

      const actuatorsRow = el('div', 'actuators-row')
      if (plot.actuators.length === 0) {
        actuatorsRow.appendChild(el('span', 'badge badge-muted', 'Sem atuadores acionados'))
      } else {
        for (const act of plot.actuators) {
          actuatorsRow.appendChild(
            el(
              'span',
              `badge ${act.state === 'on' ? 'badge-info' : 'badge-muted'}`,
              `${deviceLabel(act.device)}: ${act.state.toUpperCase()}`,
            ),
          )
        }
      }
      card.appendChild(actuatorsRow)

      plotsGrid.appendChild(card)
    }
  }

  async function renderChart(): Promise<void> {
    if (!chartCanvas) return
    if (!selectedPlot || !selectedMetric) {
      if (chart) {
        chart.destroy()
        chart = undefined
      }
      return
    }

    const params = new URLSearchParams({
      plot: selectedPlot,
      metric: selectedMetric,
      order: 'desc',
      limit: String(chartLimit),
    })
    const result = await fetchJson<PaginatedResponse<AverageItem>>(`/api/averages?${params.toString()}`)
    const points = [...result.data].reverse()

    const labels = points.map((p) => formatTime(p.calculatedAt))
    const values = points.map((p) => p.value)
    const unit = points[0]?.unit ?? ''
    const pointColors = points.map((p) => (p.anomalous ? '#ef4444' : '#10b981'))
    const pointRadii = points.map((p) => (p.anomalous ? 5 : 3))

    if (chart) {
      chart.data.labels = labels
      const dataset = chart.data.datasets[0]
      if (dataset) {
        dataset.label = `${metricLabel(selectedMetric)}${unit ? ` (${unit})` : ''}`
        dataset.data = values
        dataset.pointBackgroundColor = pointColors
        dataset.pointBorderColor = pointColors
        dataset.pointRadius = pointRadii
      }
      chart.update('none')
      return
    }

    chart = new Chart(chartCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: `${metricLabel(selectedMetric)}${unit ? ` (${unit})` : ''}`,
            data: values,
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            borderWidth: 2,
            tension: 0.25,
            fill: true,
            pointBackgroundColor: pointColors,
            pointBorderColor: pointColors,
            pointRadius: pointRadii,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: {
            labels: { color: '#e6eef4' },
          },
          tooltip: {
            callbacks: {
              afterLabel: (ctx) => {
                const item = points[ctx.dataIndex]
                if (!item) return ''
                const lines = [`Amostras: ${item.sampleCount}`]
                if (item.anomalous && item.reason) lines.push(`Anomalia: ${item.reason}`)
                return lines
              },
            },
          },
        },
        scales: {
          x: {
            ticks: { color: '#8ca0b3', maxTicksLimit: 10 },
            grid: { color: 'rgba(35, 51, 64, 0.5)' },
          },
          y: {
            ticks: { color: '#8ca0b3' },
            grid: { color: 'rgba(35, 51, 64, 0.5)' },
          },
        },
      },
    })
  }

  function renderAnomalies(items: AverageItem[]): void {
    if (!anomaliesBody) return
    anomaliesBody.innerHTML = ''
    if (items.length === 0) {
      const tr = el('tr')
      const td = el('td', 'empty-state', 'Nenhuma anomalia registrada.')
      td.colSpan = 5
      tr.appendChild(td)
      anomaliesBody.appendChild(tr)
      return
    }

    for (const item of items) {
      const tr = el('tr')
      tr.appendChild(el('td', '', formatTime(item.calculatedAt)))
      tr.appendChild(el('td', '', item.plotAddress))
      tr.appendChild(el('td', '', metricLabel(item.metric)))
      tr.appendChild(el('td', '', `${formatNumber(item.value)} ${item.unit}`))
      const reasonTd = el('td')
      reasonTd.appendChild(el('span', 'badge badge-danger', item.reason || 'Anômalo'))
      tr.appendChild(reasonTd)
      anomaliesBody.appendChild(tr)
    }
  }

  function renderActuatorEvents(items: ActuatorEventItem[]): void {
    if (!actuatorsBody) return
    actuatorsBody.innerHTML = ''
    if (items.length === 0) {
      const tr = el('tr')
      const td = el('td', 'empty-state', 'Nenhum acionamento registrado.')
      td.colSpan = 5
      tr.appendChild(td)
      actuatorsBody.appendChild(tr)
      return
    }

    for (const item of items) {
      const tr = el('tr')
      tr.appendChild(el('td', '', formatTime(item.occurredAt)))
      tr.appendChild(el('td', '', item.plotAddress))
      tr.appendChild(el('td', '', item.gateway))
      tr.appendChild(el('td', '', deviceLabel(item.device)))
      const stateTd = el('td')
      stateTd.appendChild(
        el(
          'span',
          `badge ${item.state === 'on' ? 'badge-info' : 'badge-muted'}`,
          item.state.toUpperCase(),
        ),
      )
      tr.appendChild(stateTd)
      actuatorsBody.appendChild(tr)
    }
  }

  async function refreshAll(): Promise<void> {
    try {
      const [summary, plots] = await Promise.all([
        fetchJson<SummaryData>('/api/summary'),
        fetchJson<PlotSummary[]>('/api/plots'),
      ])
      allPlots = plots
      renderSummary(summary)
      renderPlots()

      const historyParams = new URLSearchParams({ limit: '25' })
      if (scopeFilterToggle?.checked && selectedPlot) {
        historyParams.set('plot', selectedPlot)
      } else if (selectedGateway) {
        historyParams.set('gateway', selectedGateway)
      }

      const [anomalies, actuatorEvents] = await Promise.all([
        fetchJson<PaginatedResponse<AverageItem>>(`/api/anomalies?${historyParams.toString()}`),
        fetchJson<PaginatedResponse<ActuatorEventItem>>(
          `/api/actuators/events?${historyParams.toString()}`,
        ),
        renderChart(),
      ])

      renderAnomalies(anomalies.data)
      renderActuatorEvents(actuatorEvents.data)
      setStatus(true)
      showError(null)
      if (lastUpdatedEl) {
        lastUpdatedEl.textContent = `Atualizado às ${new Date().toLocaleTimeString('pt-BR')}`
      }
    } catch (error) {
      setStatus(false, 'API Indisponível')
      showError(
        `Não foi possível consultar a API (${error instanceof Error ? error.message : String(error)}). Verifique se o serviço start:api está ativo.`,
      )
    }
  }

  function configureTimer(): void {
    if (refreshTimer !== undefined) {
      window.clearInterval(refreshTimer)
      refreshTimer = undefined
    }
    const seconds = Number(refreshSelect?.value ?? '5')
    if (Number.isFinite(seconds) && seconds > 0) {
      refreshTimer = window.setInterval(() => void refreshAll(), seconds * 1000)
    }
  }

  gatewayFilter?.addEventListener('change', () => {
    selectedGateway = gatewayFilter.value
    void refreshAll()
  })

  chartPlotSelect?.addEventListener('change', () => {
    selectedPlot = chartPlotSelect.value
    void refreshAll()
  })

  chartMetricSelect?.addEventListener('change', () => {
    selectedMetric = chartMetricSelect.value
    void renderChart()
  })

  chartLimitSelect?.addEventListener('change', () => {
    chartLimit = Number(chartLimitSelect.value) || 60
    void renderChart()
  })

  scopeFilterToggle?.addEventListener('change', () => {
    void refreshAll()
  })

  refreshSelect?.addEventListener('change', configureTimer)
  refreshButton?.addEventListener('click', () => void refreshAll())

  configureTimer()
  void refreshAll()
}
