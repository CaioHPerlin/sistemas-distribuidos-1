#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
project_name="smartfarm-e2e-$$"
compose=(docker compose -f e2e/compose.yaml -p "$project_name")
psql=("${compose[@]}" exec -T postgres psql -U farm -d farm -tA -c)

cleanup() {
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1
}
trap cleanup EXIT

"${compose[@]}" up --build --detach

for attempt in {1..45}; do
  fog_logs="$("${compose[@]}" logs --no-color fog 2>&1)"
  actuator_logs="$("${compose[@]}" logs --no-color actuator 2>&1)"
  anomalous_averages="$("${psql[@]}" "SELECT gateway || '|' || plot_address FROM averages WHERE anomalous AND metric = 'temperature'" 2>/dev/null || true)"
  ventilation_events="$("${psql[@]}" "SELECT gateway || '|' || plot_address FROM actuator_events WHERE action = 'ventilation:on'" 2>/dev/null || true)"
  missing_alerts=0
  for group in a b; do
    for plot in 1 2 3; do
      address="plot-${group}${plot}:500${plot}"
      if ! grep -F "[Fog::Client][gateway-${group}:8080] Talhão ${address} · " <<< "$fog_logs" | grep -Fq "ANOMALIA temperature acima de 0"; then
        missing_alerts=$((missing_alerts + 1))
      fi
      if ! grep -Fq "Talhão ${address}: ventilation ligado" <<< "$actuator_logs"; then
        missing_alerts=$((missing_alerts + 1))
      fi
      if ! grep -Fxq "gateway-${group}:8080|${address}" <<< "$anomalous_averages"; then
        missing_alerts=$((missing_alerts + 1))
      fi
      if ! grep -Fxq "gateway-${group}:8080|${address}" <<< "$ventilation_events"; then
        missing_alerts=$((missing_alerts + 1))
      fi
    done
  done

  if ((missing_alerts == 0)); then
    gateway_a_addresses="$("${compose[@]}" exec -T gateway-a node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync("data/gateway-5001-5002-5003.sqlite"); console.log(db.prepare("SELECT DISTINCT plot_address FROM averages ORDER BY plot_address").all().map((row) => row.plot_address).join(",")); db.close()')"
    gateway_b_addresses="$("${compose[@]}" exec -T gateway-b node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; const db = new DatabaseSync("data/gateway-5001-5002-5003.sqlite"); console.log(db.prepare("SELECT DISTINCT plot_address FROM averages ORDER BY plot_address").all().map((row) => row.plot_address).join(",")); db.close()')"
    if [[ "$gateway_a_addresses" == 'plot-a1:5001,plot-a2:5002,plot-a3:5003' && "$gateway_b_addresses" == 'plot-b1:5001,plot-b2:5002,plot-b3:5003' ]]; then
      api_ok="$("${compose[@]}" exec -T api node --input-type=module -e '
        const get = async (path) => {
          const res = await fetch(`http://127.0.0.1:3000${path}`);
          if (!res.ok) throw new Error(`${path} -> ${res.status}`);
          return res.json();
        };
        const page = await fetch("http://127.0.0.1:3000/");
        const dashboardOk = page.ok && (await page.text()).includes("<table");
        const health = await get("/health");
        const summary = await get("/api/summary");
        const plots = await get("/api/plots");
        const anomalies = await get("/api/anomalies?metric=temperature&limit=50");
        const actuators = await get("/api/actuators");
        const plotAddresses = plots.map((p) => p.plotAddress).sort().join(",");
        const expected = "plot-a1:5001,plot-a2:5002,plot-a3:5003,plot-b1:5001,plot-b2:5002,plot-b3:5003";
        const ventOn = actuators.filter((a) => a.device === "ventilation" && a.state === "on").length;
        if (
          dashboardOk &&
          health.status === "ok" &&
          health.database === "connected" &&
          summary.totalPlots === 6 &&
          summary.totalGateways === 2 &&
          summary.totalAnomalies >= 6 &&
          summary.activeActuators >= 6 &&
          plotAddresses === expected &&
          anomalies.total >= 6 &&
          ventOn === 6
        ) {
          console.log("API_OK");
        }
      ' 2>/dev/null || true)"
      if [[ "$api_ok" == 'API_OK' ]]; then
        echo 'E2E OK: seis talhões nos SQLite corretos, seis alertas na FOG, seis ventilações ligadas, médias anômalas e acionamentos persistidos no PostgreSQL e expostos pela API REST e pelo dashboard'
        exit 0
      fi
    fi
  fi
  sleep 1
done

"${compose[@]}" logs
echo 'E2E falhou: faltam médias, alertas, atuações ou registros no PostgreSQL de algum talhão após 45 segundos' >&2
exit 1
