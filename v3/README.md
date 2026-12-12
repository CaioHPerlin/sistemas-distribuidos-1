# Smart Farm — v3

A v3 fecha o ciclo edge → fog → cloud. Talhões medem, gateways calculam médias, a FOG detecta anomalias e **atuadores** reagem a elas, por exemplo ligando a irrigação quando a umidade cai. A FOG publica médias (marcadas como anômalas ou não) e acionamentos num intermediário **Kafka**, consumido pela **nuvem**, que guarda o histórico e o expõe por APIs a um dashboard web e a um app móvel.

## Arquitetura

| Camada | Papel | Componentes |
| --- | --- | --- |
| Edge | Baixa latência; opera mesmo sem internet | Talhões (sensores), gateways, serviço de médias |
| Fog | Coordenação regional e resposta operacional (servidor local) | FOG, serviço de anomalias, serviço de atuadores, intermediário Kafka |
| Cloud | Histórico e visualização | Ingestão de eventos, persistência em PostgreSQL, API REST e dashboard web (implementados); app móvel (futuro) |

Fluxo:

1. Cada talhão é um servidor TCP que envia leituras ao gateway conectado.
2. O gateway pede as médias ao serviço gRPC de médias, grava-as no seu SQLite e as transmite à FOG por TCP.
3. A FOG envia cada média, com o endereço do talhão, ao serviço gRPC de anomalias.
4. O serviço de anomalias classifica a média e decide a reação. Se uma regra pede um dispositivo, ele comanda o serviço de atuadores por gRPC e devolve à FOG as ações confirmadas.
5. A FOG registra alertas e ações e publica no intermediário Kafka cada média (com `anomalous` e `reason`) e cada ação confirmada.
6. Na nuvem, a ingestão assina o intermediário e grava os eventos no PostgreSQL; a API REST os expõe ao dashboard web e a clientes externos (como o app móvel).

Os componentes da edge e da fog não dependem da nuvem: sem internet, alertas e atuadores continuam funcionando. Isso inclui o próprio Kafka: a FOG não espera o broker para conectar aos gateways e, enquanto ele estiver fora do ar, segue analisando e acionando, e os eventos para a nuvem esperam numa fila em memória (até 10 000) que é enviada quando ele volta. A fila se perde se a FOG reiniciar; os motivos estão em `src/fog/publisher.ts`.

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
| Ingestão da nuvem | `src/cloud/ingest` | `start:ingest` | `--database-url`, `--kafka` | `Ingest` |
| API REST | `src/cloud/api` | `start:api` | `--port`, `--database-url` | `Api` |
| Dashboard Web | `dashboard/` | servido por `start:api` | — | — |

## Executar localmente

Requer Node.js 22.13 ou superior. Execute `npm install && npm run build` dentro de `v3/`. Depois, em terminais separados:

```bash
npm run start:average -- --port=4000
npm run start:actuator -- --port=4200
npm run start:anomaly -- --port=4100 --actuator=4200
npm run start:plot -- --port=5001
npm run start:plot -- --port=5002
npm run start:gateway -- --plots=5001,5002
npm run start:fog -- --gateways=8080 --anomaly=4100 --kafka=9092
npm run start:ingest -- --kafka=9092 --database-url=postgres://farm:farm@127.0.0.1:5432/farm
npm run start:api -- --database-url=postgres://farm:farm@127.0.0.1:5432/farm
```

O `--` separa as flags do componente das flags do npm. Kafka e PostgreSQL (veja "Intermediário Kafka e nuvem") podem subir depois: a FOG funciona sem o broker e começa a publicar quando ele responder, e ingestão e API tentam reconectar a cada 2 s.

O gateway tenta reconectar a talhões que ainda não subiram. Outro gateway pode usar `--plots=5003 --port=8081`; inclua `8081` em `--gateways=8080,8081` na FOG. Endereços sem host usam `127.0.0.1`.

Para testar o desenho completo com Docker Compose, execute `bash e2e/run.sh` dentro de `v3/`. O teste sobe 16 containers isolados: seis talhões (três por gateway), dois gateways, a FOG, os serviços de médias, anomalias e atuadores, o broker Kafka, o PostgreSQL, a ingestão e a API REST (com o dashboard). Confirma que cada SQLite contém apenas os três talhões do respectivo gateway, que a FOG registra seis alertas com gateway e talhão corretos, que o serviço de atuadores liga a ventilação dos seis talhões e que a ingestão grava no PostgreSQL, via Kafka, as médias anômalas e os acionamentos dos seis talhões (conferido por consultas SQL, pelos endpoints da API REST e pela página do dashboard). Os containers e a rede são removidos ao terminar.

Só `--plots` é obrigatório; as demais opções têm padrão: `--average=4000`, `--port=8080`, `--window-ms=5000` e `--publish-ms=5000`. `--window-ms` define quantos milissegundos anteriores a cada cálculo contam para a média; `--publish-ms` define a cadência do cálculo e da gravação. O servidor do gateway transmite novos registros do SQLite à FOG nessa mesma cadência. Uma janela sem leituras não gera registro. Janelas se sobrepõem quando `window-ms` é maior que `publish-ms`.

O comando `start:gateway` inicia cliente e servidor juntos. `--client-only` desliga o servidor; `--server-only` desliga o cliente. Nos dois casos, `--plots` seleciona o mesmo banco `data/gateway-<portas>.sqlite`. Para separar os papéis em dois processos, inicie ambos com a mesma lista de talhões, um com `--client-only` e outro com `--server-only`.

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

Para uma nova grandeza com reação, basta uma linha, por exemplo `wind: { max: 60, device: 'windbreak' }`. Várias grandezas podem usar o mesmo dispositivo (por exemplo, temperatura alta e umidade baixa ligando `irrigation`): cada regra decide, com sua própria histerese, se quer o dispositivo ligado, e ele fica ligado enquanto qualquer uma pedir.

O serviço guarda o pedido de cada regra e o estado de cada dispositivo por talhão e só envia um comando quando o estado precisa mudar, não a cada média. Ele espera a confirmação do atuador por até 1 s e devolve à FOG, em `actions`, só os comandos confirmados (por exemplo `irrigation:on`). Se o atuador estiver fora do ar, os alertas continuam e o comando é repetido na média seguinte. Na primeira média de cada dispositivo, o serviço envia o estado atual mesmo sem mudança, o que ressincroniza o atuador depois de um reinício.

`--actuator` é opcional: sem ele, o serviço só classifica as médias. As opções `--max` e `--min` sobrescrevem só os limites das grandezas informadas, mantendo `device` e `off`. O teste e2e usa esse recurso para forçar alertas e acionamentos:

```bash
npm run start:anomaly -- --port=4100 --max=temperature:0 --actuator=4200
```

Os atuadores são deliberadamente simples. `ActuatorService.Set` (`proto/actuators.proto`) recebe talhão, dispositivo e estado, aplica, registra a mudança no log e responde com o estado e se houve mudança. Eles não conhecem regras nem o motivo do comando.

A FOG preserva `plot_address` do registro do gateway enquanto aguarda a resposta gRPC; assim alertas e ações identificam o talhão mesmo com vários gateways e talhões analisados ao mesmo tempo. A FOG se conecta ao gateway, nunca o contrário. Novas conexões recebem somente registros futuros; não há replay após desconexão.

## Intermediário Kafka e nuvem

```text
FOG --publica--> Kafka (tópicos "averages" e "actuators") --assinatura--> ingestão da nuvem --grava--> PostgreSQL --> API REST (Fastify) --> Dashboard Web
```

- **Biblioteca**: [`@kafkats/client`](https://www.npmjs.com/package/@kafkats/client), cliente Kafka em TypeScript puro.
- **Broker**: Apache Kafka em modo KRaft (sem ZooKeeper). No e2e, o serviço `kafka` do Compose usa `apache/kafka:3.9.0`. Para rodar localmente, suba um broker em `127.0.0.1:9092`, por exemplo `docker compose up -d kafka postgres` (veja abaixo) ou `docker run --rm -p 9092:9092 apache/kafka:3.9.0`. O broker fica na fog: a resposta operacional não depende da nuvem estar acessível.
- **Produtor (FOG)**: `src/fog/publisher.ts`, usado em `src/fog/client.ts` onde estavam os marcadores. Para cada média recebida do gateway, a FOG consulta o serviço de anomalias e publica:
  - em `averages`: `event_id`, `gateway`, `plot_address`, `metric`, `value`, `unit`, `sample_count`, `calculated_at`, `anomalous` e `reason` (vazio se não anômala), para todas as médias;
  - em `actuators`: `event_id`, `gateway`, `plot_address`, `action` (por exemplo `ventilation:on`) e `occurred_at`, para cada ação confirmada.

  `event_id` é um UUID gerado pela FOG para cada evento. A chave da mensagem é o endereço do talhão, então os eventos de um talhão chegam em ordem. Se o serviço de anomalias falhar, nada é publicado para aquela média e o erro é registrado.
- **Consumidor (nuvem)**: `src/cloud/ingest/main.ts`. Assina os dois tópicos no grupo `--group` (padrão `cloud-ingest`), grava cada evento válido no PostgreSQL e registra no log, marcando `ANOMALIA` quando `anomalous` é verdadeiro. Mensagens inválidas (JSON quebrado, campos faltando ou datas inválidas) são registradas como erro e ignoradas. Um grupo novo começa lendo desde o início dos tópicos (`autoOffsetReset: 'earliest'`), e o Kafka guarda os offsets do grupo.
- **Persistência**: PostgreSQL acessado com [Drizzle ORM](https://orm.drizzle.team/) (`drizzle-orm` + `pg`). O esquema está em `src/cloud/ingest/schema.ts` e o acesso em `src/cloud/ingest/database.ts`.
  - Tabela `averages`: uma linha por média (`gateway`, `plot_address`, `metric`, `value`, `unit`, `sample_count`, `calculated_at`, `anomalous`, `reason`, `received_at`).
  - Tabela `actuator_events`: uma linha por acionamento (`gateway`, `plot_address`, `action`, `occurred_at`, `received_at`).
  - Em ambas, `event_id` é único: a gravação é idempotente, então uma reentrega do Kafka (a mesma mensagem lida de novo) não duplica linhas, e a ingestão registra no log que a ignorou. A posição no Kafka (`kafka_partition`, `kafka_offset`) fica gravada só como informação: ela não serve de chave porque recomeça em 0 quando o broker é recriado (por exemplo, `docker compose down`, já que o Kafka não tem volume), e eventos novos seriam confundidos com antigos e descartados.
  - Se o banco cair durante o consumo, a ingestão repete a gravação a cada 2 s e o offset só avança depois dela. Por simplicidade, isso vale para qualquer erro do banco: uma mensagem que nunca possa ser gravada travaria a sua partição (num sistema real, ela iria para um tópico de mensagens com falha).
- **Migrações**: arquivos `.sql` versionados em `drizzle/`, aplicados pela própria ingestão ao iniciar (as já aplicadas são ignoradas), antes de consumir o Kafka. Depois de alterar `schema.ts`, rode `npm run db:generate` e commite os arquivos novos em `drizzle/` (inclusive `drizzle/meta/`).
- **Banco local**: por exemplo `docker compose up -d kafka postgres` ou `docker run --rm -p 5432:5432 -e POSTGRES_USER=farm -e POSTGRES_PASSWORD=farm -e POSTGRES_DB=farm postgres:17-alpine`. Consulta de exemplo: `psql postgres://farm:farm@127.0.0.1:5432/farm -c "SELECT plot_address, metric, value, anomalous FROM averages ORDER BY id DESC LIMIT 10"`.
- **Outros consumidores**: qualquer serviço pode assinar os tópicos com seu próprio `--group` e receberá todos os eventos, sem alterar a FOG.
- **Opções**: `start:fog ... --kafka=<host:porta,...>` e `start:ingest --database-url=<postgres://usuario:senha@host:porta/banco> [--kafka=<host:porta,...>] [--group=<nome>]`. O Kafka usa `127.0.0.1:9092` por padrão, e a URL do banco também pode vir da variável de ambiente `DATABASE_URL`.
- **Tópicos**: criados automaticamente pela FOG ou pela ingestão, com 3 partições e fator de replicação 1 (adequado a um broker único de teste).

### Executar a nuvem (API + Dashboard)

Com PostgreSQL, Kafka e `start:ingest` ativos:

```bash
# Subir todo o fluxo (edge, fog, kafka, postgres, ingestão e API com dashboard) com Docker Compose:
docker compose up --build

# Ou subir apenas Kafka (9092) e PostgreSQL (5432) para rodar os serviços localmente:
docker compose up -d kafka postgres

# Em rede (outros PCs do lab conectando neste Kafka):
KAFKA_ADVERTISED_HOST=<IP-DESTA-MAQUINA> docker compose up -d kafka postgres

# Rodando os componentes da nuvem localmente, após compilar v3/:
npm run start:ingest -- --kafka=127.0.0.1:9092 --database-url=postgres://farm:farm@127.0.0.1:5432/farm
npm run start:api -- --database-url=postgres://farm:farm@127.0.0.1:5432/farm
```

O dashboard é servido pela própria API, em `http://localhost:3000` (local ou no Docker Compose). São três arquivos estáticos em `dashboard/` (`index.html`, `app.js` e `style.css`), sem dependências nem build próprios: o `npm run build` só confere os tipos de `app.js` (JavaScript com JSDoc, via `dashboard/tsconfig.json`) e o `npm run format:check` confere a formatação, ambos também no CI.

A página tem duas abas. **Médias** é uma tabela com todas as médias que chegaram à nuvem, paginada de 100 em 100, com filtros de talhão (agrupado por gateway), grandeza e só anomalias; médias anômalas aparecem destacadas, com o motivo. A seção "Gráficos", fechada por padrão, mostra as últimas 60 médias de cada grandeza do talhão escolhido, com os pontos anômalos em vermelho. **Atuadores** mostra o estado atual de cada dispositivo por talhão e, abaixo, o histórico das ações enviadas aos atuadores (ligar/desligar), com filtros de talhão e dispositivo. A aba aberta fica no endereço (`#medias` ou `#atuadores`), e os dados são atualizados a cada 5 s.

### Endpoints da API

- `GET /` — dashboard web.
- `GET /health` — status da API e conexão com o PostgreSQL.
- `GET /api/summary` — contadores gerais (talhões distintos por gateway, gateways, médias, anomalias, atuadores ligados).
- `GET /api/plots` e `GET /api/plots/:gateway/:plotAddress` — últimas métricas e estado atual dos atuadores por talhão. Um talhão é identificado pelo gateway e pelo endereço, pois gateways diferentes podem ter talhões no mesmo endereço.
- `GET /api/averages` — histórico de médias com filtros `plot`, `gateway`, `metric`, `anomalous`, `from`, `to`, `order`, `limit`, `offset`.
- `GET /api/anomalies` — histórico de médias anômalas (mesmos filtros).
- `GET /api/actuators` — estado atual (`on`/`off`) de cada dispositivo por talhão (`plot`, `gateway`).
- `GET /api/actuators/events` — histórico de acionamentos (`plot`, `gateway`, `device`, `state`, `from`, `to`, `limit`, `offset`).

Erros seguem um contrato único (`src/cloud/api/errors.ts`): toda resposta 4xx/5xx tem o corpo `{ "error": { "code": "...", "message": "..." } }`, com `code` entre `invalid_query` (400, parâmetro inválido), `bad_request` (400, requisição malformada), `not_found` (404, rota ou talhão inexistente) e `internal_error` (500). Mensagens internas, como erros de SQL ou de conexão, nunca saem da API: um erro inesperado responde `internal_error` com texto genérico, e o detalhe vai só para o log do servidor. `GET /health` é a exceção: responde 200 ou 503 com `{ status, database, timestamp }`.

## Contratos e máquinas diferentes

As leituras usam o contrato de `src/plot/protocol.ts`: um horário e um mapa `measurements` de grandeza para `{ value, unit }`. A lista `SENSORS` em `src/plot/sensors.ts` define as grandezas, unidades e faixas simuladas.

Para incluir uma nova grandeza, por exemplo vento, acrescente uma linha a `SENSORS`:

```ts
{ metric: 'wind', unit: 'km/h', min: 0, max: 80, step: 5 },
```

Gateway, serviço de médias, SQLite e FOG tratam qualquer grandeza sem alteração. Para alertas e reações, acrescente uma regra em `LIMITS`.

O SQLite do gateway guarda uma linha por talhão, janela e grandeza (`metric`, `value`, `unit`, `sample_count`). O gateway transmite cada linha como um JSON por linha à FOG. Os contratos gRPC ficam em `proto/`: `averages.proto` recebe e devolve mapas por grandeza; `anomalies.proto` recebe talhão, grandeza e valor e devolve se é anômala, o motivo e as ações; `actuators.proto` liga e desliga dispositivos. Os `.proto` são carregados em tempo de execução por `src/common/grpc.ts`, sem geração de código; o caminho é resolvido com `fileURLToPath` e funciona em Windows, Linux e macOS.

Em máquinas diferentes, instale e compile `v3/` em cada uma. Abra as portas TCP dos talhões (`5001`, `5002`) para o gateway, a porta TCP do gateway (`8080`) para a FOG, a porta gRPC das médias (`4000`) para o gateway, a de anomalias (`4100`) para a FOG, a de atuadores (`4200`) para o serviço de anomalias a do Kafka (`9092`) para a FOG e para a ingestão (o `KAFKA_ADVERTISED_LISTENERS` do broker deve usar um endereço alcançável por eles) e a do PostgreSQL (`5432`) para a ingestão. Use endereços completos:

```bash
# Gateway: talhões e serviço de médias remotos
npm run start:gateway -- --plots=192.168.1.21:5001,192.168.1.22:5002 --average=192.168.1.30:4000

# Serviço de anomalias: atuadores remotos
npm run start:anomaly -- --port=4100 --actuator=192.168.1.60:4200

# FOG: gateway, serviço de anomalias e Kafka remotos
npm run start:fog -- --gateways=192.168.1.40:8080 --anomaly=192.168.1.50:4100 --kafka=192.168.1.70:9092

# Ingestão da nuvem: Kafka e PostgreSQL remotos
npm run start:ingest -- --kafka=192.168.1.70:9092 --database-url=postgres://farm:farm@192.168.1.80:5432/farm
```

## Logs

Os logs seguem `[Módulo::Client|Server][endereço] Mensagem`. Cada processo escreve em seu próprio stdout, mas todos usam o mesmo formatador. Exemplo de um ciclo completo, da média gravada ao dispositivo ligado:

```
[Gateway::Client][127.0.0.1:5002] Média #14 gravada: humidity = 27.3% (5 amostras)
[AnomalyService::Server][0.0.0.0:4100] Talhão 127.0.0.1:5002: irrigation:on (humidity = 27.3)
[ActuatorService::Server][0.0.0.0:4200] Talhão 127.0.0.1:5002: irrigation ligado
[Fog::Client][127.0.0.1:8080] Talhão 127.0.0.1:5002 · #14 humidity = 27.3% · ANOMALIA humidity abaixo de 30 · irrigation:on
[Fog::Client][127.0.0.1:8080] Talhão 127.0.0.1:5002 · #15 temperature = 24.1°C · normal
```

A FOG escreve uma linha por média analisada: talhão, número da média no SQLite do gateway (o mesmo `#14` do log do gateway), grandeza e valor, resultado (`normal` ou `ANOMALIA` com o motivo) e as ações confirmadas, se houver. Quando o gateway, o serviço de anomalias ou o Kafka caem, a FOG registra a queda uma vez, com o efeito (por exemplo, eventos não publicados), e depois a volta, com quantas falhas ocorreram no período, em vez de repetir o erro a cada tentativa.

Como na v1, o fluxo dos sensores usa JSON diretamente por evento `data` para manter o exemplo acadêmico simples; o fluxo contínuo gateway–FOG usa linhas para delimitar mensagens TCP corretamente.
