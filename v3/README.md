# Smart Farm — v3

A v3 fecha o ciclo edge → fog → cloud. Talhões medem, gateways calculam médias, a FOG detecta anomalias e **atuadores** reagem a elas, por exemplo ligando a irrigação quando a umidade cai. A FOG publica anomalias e acionamentos num intermediário **Kafka**, consumido pela **nuvem**, que guarda o histórico e o expõe por APIs a um dashboard web e a um app móvel.

## Arquitetura

| Camada | Papel | Componentes |
| --- | --- | --- |
| Edge | Baixa latência; opera mesmo sem internet | Talhões (sensores), gateways, serviço de médias |
| Fog | Coordenação regional e resposta operacional (servidor local) | FOG, serviço de anomalias, serviço de atuadores, intermediário Kafka |
| Cloud | Histórico e visualização | Ingestão de eventos, persistência, APIs, dashboard web e app móvel |

Fluxo:

1. Cada talhão é um servidor TCP que envia leituras ao gateway conectado.
2. O gateway pede as médias ao serviço gRPC de médias, grava-as no seu SQLite e as transmite à FOG por TCP.
3. A FOG envia cada média, com o endereço do talhão, ao serviço gRPC de anomalias.
4. O serviço de anomalias classifica a média e decide a reação. Se uma regra pede um dispositivo, ele comanda o serviço de atuadores por gRPC e devolve à FOG as ações confirmadas.
5. A FOG registra alertas e ações e os publica no intermediário Kafka (KafkaTS).
6. Na nuvem, a ingestão assina o intermediário e grava os eventos; APIs os expõem ao dashboard web e ao app móvel.

Os componentes da edge e da fog não dependem da nuvem: sem internet, alertas e atuadores continuam funcionando.

### Formas de comunicação

| Comunicação | Onde | Por quê |
| --- | --- | --- |
| Socket TCP | Talhão → gateway → FOG | Fluxos contínuos: um lado só envia, sem esperar resposta |
| gRPC | Gateway → médias; FOG → anomalias; anomalias → atuadores | Pedido com resposta: contrato tipado, prazo (`deadline`) e confirmação |
| Kafka | FOG → nuvem | Publicação de eventos para vários consumidores, sem acoplar a FOG a eles |

## Componentes e nomes

Cada componente usa o mesmo nome na pasta, no script, na flag que aponta para ele e nos logs:

| Componente | Pasta | Script | Flag que aponta para ele | Log |
| --- | --- | --- | --- | --- |
| Talhão | `src/plot` | `start:plot` | `--plots` (gateway) | `Plot` |
| Gateway | `src/gateway` | `start:gateway` | `--gateways` (FOG) | `Gateway` |
| Serviço de médias | `src/services/average` | `start:average` | `--average` (gateway) | `AverageService` |
| Serviço de anomalias | `src/services/anomaly` | `start:anomaly` | `--anomaly` (FOG) | `AnomalyService` |
| Serviço de atuadores | `src/services/actuator` | `start:actuator` | `--actuator` (anomalias) | `ActuatorService` |
| FOG | `src/fog` | `start:fog` | — | `Fog` |
| Ingestão | `src/cloud/ingest` | `start:ingest` | `--database-url`, `--kafka` | `Ingest` |
| API REST | `src/cloud/api` | `start:api` | `--port`, `--database-url` | `Api` |
| Dashboard Web | `dashboard/` | `start:dashboard` | `--port`, `--api` | — |

## Executar localmente

Requer Node.js 22.13 ou superior. Execute `npm install && npm run build` (ou `pnpm install && pnpm run build`) dentro de `v3/`. Depois, em terminais separados:

```bash
# Com npm (use `--` antes das flags):
npm run start:average -- --port=4000
npm run start:actuator -- --port=4200
npm run start:anomaly -- --port=4100 --actuator=4200
npm run start:plot -- --port=5001
npm run start:plot -- --port=5002
npm run start:gateway -- --plots=5001,5002 --average=4000 --port=8080 --window-ms=5000 --publish-ms=5000
npm run start:fog -- --gateways=8080 --anomaly=4100
```

Com `pnpm`, o `--` é opcional (ex.: `pnpm run start:average --port=4000`).

O gateway tenta reconectar a talhões que ainda não subiram. Outro gateway pode usar `--plots=5003 --average=4000 --port=8081`; inclua `8081` em `--gateways=8080,8081` na FOG. Endereços sem host usam `127.0.0.1`.

Para testar o desenho completo com Docker Compose, execute `bash e2e/run.sh` dentro de `v3/`. O teste sobe 12 containers isolados: seis talhões (três por gateway), dois gateways, a FOG e os serviços de médias, anomalias e atuadores. Confirma que cada SQLite contém apenas os três talhões do respectivo gateway, que a FOG registra seis alertas com gateway e talhão corretos e que o serviço de atuadores liga a ventilação dos seis talhões. Os containers e a rede são removidos ao terminar.

`--window-ms` define quantos milissegundos anteriores a cada cálculo contam para a média; `--publish-ms` define a cadência do cálculo e da gravação. O servidor do gateway transmite novos registros do SQLite à FOG nessa mesma cadência. Uma janela sem leituras não gera registro. Janelas se sobrepõem quando `window-ms` é maior que `publish-ms`.

O comando `start:gateway` inicia cliente e servidor juntos. `--client-only` desliga o servidor; `--server-only` desliga o cliente. Nos dois casos, `--plots` seleciona o mesmo banco `data/gateway-<portas>.sqlite`; em modo cliente, `--average` é obrigatório. O servidor usa `--port=8080` por padrão. Para separar os papéis em dois processos, inicie ambos com a mesma lista de talhões, um com `--client-only` e outro com `--server-only`.

## Regras de anomalia e atuadores

O serviço de anomalias é o dono das regras: decide o que é anômalo **e** o que fazer a respeito. As regras ficam em `LIMITS`, no arquivo `src/services/anomaly/limits.ts`:

```ts
export const LIMITS: Limits = {
  temperature: { max: 35, device: 'ventilation', off: 32 },
  humidity: { min: 30, device: 'irrigation', off: 40 },
  rainfall: { max: 40 },
}
```

- `min` e `max` definem a faixa aceitável. Fora dela, a média é anômala e a FOG registra um alerta. Uma grandeza sem regra nunca gera alerta.
- `device` é o dispositivo do talhão que deve ser ligado enquanto a grandeza estiver fora da faixa. Uma regra sem `device`, como `rainfall` acima, só alerta.
- `off` é o valor em que o dispositivo desliga (histerese). No exemplo, a irrigação liga com umidade abaixo de 30% e só desliga acima de 40%; sem `off`, desliga ao voltar ao próprio limite. Use um único limite (`min` ou `max`) nas regras com `device`.

Para uma nova grandeza com reação, basta uma linha, por exemplo `wind: { max: 60, device: 'windbreak' }`.

O serviço guarda o estado de cada dispositivo por talhão e só envia um comando quando o estado precisa mudar, não a cada média. Ele espera a confirmação do atuador por até 1 s e devolve à FOG, em `actions`, só os comandos confirmados (por exemplo `irrigation:on`). Se o atuador estiver fora do ar, os alertas continuam e o comando é repetido na média seguinte. Na primeira média de cada dispositivo, o serviço envia o estado atual mesmo sem mudança, o que ressincroniza o atuador depois de um reinício.

`--actuator` é opcional: sem ele, o serviço só classifica as médias. As opções `--max` e `--min` sobrescrevem só os limites das grandezas informadas, mantendo `device` e `off`. O teste e2e usa esse recurso para forçar alertas e acionamentos:

```bash
pnpm run start:anomaly --port=4100 --max=temperature:0 --actuator=4200
```

Os atuadores são deliberadamente simples. `ActuatorService.Set` (`proto/actuators.proto`) recebe talhão, dispositivo e estado, aplica, registra a mudança no log e responde com o estado e se houve mudança. Eles não conhecem regras nem o motivo do comando.

A FOG preserva `plot_address` do registro do gateway enquanto aguarda a resposta gRPC; assim alertas e ações identificam o talhão mesmo com vários gateways e talhões analisados ao mesmo tempo. A FOG se conecta ao gateway, nunca o contrário. Novas conexões recebem somente registros futuros; não há replay após desconexão.

## Intermediário Kafka e nuvem

A FOG publica dois tipos de evento no intermediário Kafka, usando KafkaTS: anomalias (talhão, grandeza, valor e motivo) e acionamentos de atuadores (talhão e ação). Os pontos de publicação estão marcados em `src/fog/client.ts`. Do lado da nuvem, a ingestão (`src/cloud/ingest`) assina o intermediário e grava os eventos no PostgreSQL via Drizzle ORM; a API REST (`src/cloud/api`, em Fastify) expõe o histórico para o dashboard web (`dashboard/`, em Astro) e para clientes externos (como o app móvel). Como o intermediário fica na fog, a resposta operacional não depende da nuvem estar acessível.

### Executar a nuvem (API + Dashboard)

Com PostgreSQL, Kafka e `start:ingest` ativos:

```bash
# Subir todo o fluxo (edge, fog, kafka, postgres, ingest, api e dashboard) com Docker Compose:
docker compose up --build

# Ou subir apenas Kafka (9092) e PostgreSQL (5432) para rodar os serviços localmente:
docker compose up -d kafka postgres

# Em rede (outros PCs do lab conectando neste Kafka):
KAFKA_ADVERTISED_HOST=<IP-DESTA-MAQUINA> docker compose up -d kafka postgres

# Rodando os componentes da nuvem localmente, após compilar v3/ e instalar as dependências do dashboard:
npm --prefix dashboard install
npm run start:ingest -- --kafka=127.0.0.1:9092 --database-url=postgres://farm:farm@127.0.0.1:5432/farm
npm run start:api -- --port=3000 --database-url=postgres://farm:farm@127.0.0.1:5432/farm
npm run start:dashboard -- --port=4321 --api=3000
```

Com `pnpm`, também é possível executar diretamente sem `--` (por exemplo `pnpm --dir dashboard install` e `pnpm run start:dashboard --port=4321 --api=3000`). No Docker Compose (`compose.yaml`), a API fica disponível em `http://localhost:3000` e o dashboard em `http://localhost:4321`.

### Endpoints da API

- `GET /health` — status da API e conexão com o PostgreSQL.
- `GET /api/summary` — contadores gerais (talhões, gateways, médias, anomalias, atuadores ligados).
- `GET /api/plots` e `GET /api/plots/:plotAddress` — últimas métricas e estado atual dos atuadores por talhão.
- `GET /api/averages` — histórico de médias com filtros `plot`, `gateway`, `metric`, `anomalous`, `from`, `to`, `order`, `limit`, `offset`.
- `GET /api/anomalies` — histórico de médias anômalas (mesmos filtros).
- `GET /api/actuators` — estado atual (`on`/`off`) de cada dispositivo por talhão (`plot`, `gateway`).
- `GET /api/actuators/events` — histórico de acionamentos (`plot`, `gateway`, `device`, `state`, `from`, `to`, `limit`, `offset`).

## Contratos e máquinas diferentes

As leituras usam o contrato de `src/plot/protocol.ts`: um horário e um mapa `measurements` de grandeza para `{ value, unit }`. A lista `SENSORS` em `src/plot/sensors.ts` define as grandezas, unidades e faixas simuladas.

Para incluir uma nova grandeza, por exemplo vento, acrescente uma linha a `SENSORS`:

```ts
{ metric: 'wind', unit: 'km/h', min: 0, max: 80, step: 5 },
```

Gateway, serviço de médias, SQLite e FOG tratam qualquer grandeza sem alteração. Para alertas e reações, acrescente uma regra em `LIMITS`.

O SQLite do gateway guarda uma linha por talhão, janela e grandeza (`metric`, `value`, `unit`, `sample_count`). O gateway transmite cada linha como um JSON por linha à FOG. Os contratos gRPC ficam em `proto/`: `averages.proto` recebe e devolve mapas por grandeza; `anomalies.proto` recebe talhão, grandeza e valor e devolve se é anômala, o motivo e as ações; `actuators.proto` liga e desliga dispositivos. Os `.proto` são carregados em tempo de execução por `src/common/grpc.ts`, sem geração de código; o caminho é resolvido com `fileURLToPath` e funciona em Windows, Linux e macOS.

Em máquinas diferentes, instale e compile `v3/` em cada uma. Abra as portas TCP dos talhões (`5001`, `5002`) para o gateway, a porta TCP do gateway (`8080`) para a FOG, a porta gRPC das médias (`4000`) para o gateway, a de anomalias (`4100`) para a FOG e a de atuadores (`4200`) para o serviço de anomalias. Use endereços completos:

```bash
# Gateway: talhões e serviço de médias remotos
pnpm run start:gateway --plots=192.168.1.21:5001,192.168.1.22:5002 --average=192.168.1.30:4000 --port=8080

# Serviço de anomalias: atuadores remotos
pnpm run start:anomaly --port=4100 --actuator=192.168.1.60:4200

# FOG: gateway e serviço de anomalias remotos
pnpm run start:fog --gateways=192.168.1.40:8080 --anomaly=192.168.1.50:4100
```

## Logs

Os logs seguem `[Módulo::Client|Server][endereço] Mensagem`. Cada processo escreve em seu próprio stdout, mas todos usam o mesmo formatador. Exemplo de um ciclo completo, da média gravada ao dispositivo ligado:

```
[Gateway::Client][127.0.0.1:5002] Média #14 gravada: humidity = 27.3% (5 amostras)
[AnomalyService::Server][0.0.0.0:4100] Talhão 127.0.0.1:5002: irrigation:on (humidity = 27.3)
[ActuatorService::Server][0.0.0.0:4200] Talhão 127.0.0.1:5002: irrigation ligado
[Fog::Client][127.0.0.1:8080] Talhão 127.0.0.1:5002: humidity abaixo de 30 (média 27.3%)
[Fog::Client][127.0.0.1:8080] Talhão 127.0.0.1:5002: atuador irrigation:on
```

Como na v1, o fluxo dos sensores usa JSON diretamente por evento `data` para manter o exemplo acadêmico simples; o fluxo contínuo gateway–FOG usa linhas para delimitar mensagens TCP corretamente.
