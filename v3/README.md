# Smart Farm — v3

A v3 acrescenta **Kafka (pub/sub)** entre a FOG e a Cloud: a FOG publica cada média (já marcada como anômala ou não) no tópico `averages`, e o serviço de ingestão da Cloud assina o tópico e registra cada evento recebido no log (sem banco de dados por enquanto). O broker Kafka é o intermediário; a FOG e a ingestão nunca se conectam diretamente. Veja a seção "Kafka" abaixo.

Cada talhão é um servidor TCP que envia leituras ao gateway conectado. O gateway é cliente dos talhões e do serviço gRPC de médias; grava as médias em seu SQLite e também é servidor TCP para a FOG. A FOG inicia conexões aos gateways, recebe novas médias e chama o serviço gRPC de anomalias. Um alerta informa o endereço do gateway **e** o endereço completo do talhão.

## Executar localmente

Requer Node.js 24.15 ou superior. Execute `pnpm install` e `pnpm run build` dentro de `v3/`. Depois, em terminais separados:

```bash
pnpm run start:microservice --port=4000
pnpm run start:anomaly --port=4100
pnpm run start:plots --port=5001
pnpm run start:plots --port=5002
pnpm run start:gateway --lots=5001,5002 --service=4000 --port=8080 --window-ms=5000 --publish-ms=5000
pnpm run start:fog --gateways=8080 --anomaly=4100 --kafka=9092
pnpm run start:ingest --kafka=9092
```

O Kafka precisa estar no ar antes (veja "Kafka"). FOG e ingestão tentam reconectar a cada 2 s se o broker ainda não subiu.

O gateway tenta reconectar a talhões que ainda não subiram. Outro gateway pode usar `--lots=5003 --service=4000 --port=8081`; inclua `8081` em `--gateways=8080,8081` na FOG. Endereços sem host usam `127.0.0.1`.

Para testar o desenho completo com Docker Compose, execute `bash e2e/run.sh` dentro de `v3/`. O teste sobe 13 containers isolados: seis talhões (três por gateway), dois gateways, a FOG, os serviços de médias e anomalias, o broker Kafka e a ingestão da Cloud. Confirma que cada SQLite contém apenas os três talhões do respectivo gateway, que a FOG registra seis alertas com gateway e talhão corretos e que a ingestão recebeu, via Kafka, as médias de temperatura anômalas dos seis talhões (conferido pelo log). Os containers e a rede são removidos ao terminar.

`--window-ms` define quantos milissegundos anteriores a cada cálculo contam para a média; `--publish-ms` define a cadência do cálculo e da gravação. O servidor do gateway transmite novos registros do SQLite à FOG nessa mesma cadência. Uma janela sem leituras não gera registro. Janelas se sobrepõem quando `window-ms` é maior que `publish-ms`. O antigo `--batch-size` foi substituído por esses parâmetros temporais.

O comando `start:gateway` inicia cliente e servidor juntos. `--client-only` desliga o servidor; `--server-only` desliga o cliente. Nos dois casos, `--lots` seleciona o mesmo banco `data/gateway-<portas>.sqlite`; em modo cliente, `--service` é obrigatório. O servidor usa `--port=8080` por padrão. Para separar os papéis em dois processos, inicie ambos com a mesma lista de talhões, um com `--client-only` e outro com `--server-only`.

## Kafka (FOG → Cloud)

```text
FOG --publica--> Kafka (tópico "averages") --assinatura--> ingestão da Cloud (log)
```

- **Biblioteca**: [`@kafkats/client`](https://www.npmjs.com/package/@kafkats/client), cliente Kafka em TypeScript puro (sem dependências nativas).
- **Broker**: Apache Kafka em modo KRaft (sem ZooKeeper). No e2e, o serviço `kafka` do Compose usa `apache/kafka:3.9.0`. Para rodar localmente, suba um broker em `127.0.0.1:9092`, por exemplo `docker run --rm -p 9092:9092 apache/kafka:3.9.0`.
- **Produtor (FOG)**: `src/fog/publisher.ts`. Para cada média recebida do gateway, a FOG consulta o serviço de anomalias e publica um evento JSON em `averages` com `gateway`, `plot_address`, `metric`, `value`, `unit`, `sample_count`, `calculated_at`, `anomalous` e `reason` (vazio se não anômala). A chave da mensagem é o endereço do talhão, então as médias de um talhão chegam em ordem. Se o serviço de anomalias falhar, a média não é publicada e o erro é registrado.
- **Consumidor (Cloud)**: `src/cloud-ingest/main.ts`. Assina `averages` no grupo `--group` (padrão `cloud-ingest`) e registra cada evento válido no log, marcando `ANOMALIA` quando `anomalous` é verdadeiro. Mensagens inválidas são registradas como erro e ignoradas. Não há persistência: um grupo novo começa lendo desde o início do tópico (`autoOffsetReset: 'earliest'`), e o Kafka guarda os offsets do grupo.
- **Outros consumidores**: qualquer serviço pode assinar `averages` com seu próprio `--group` e receberá todas as médias, sem alterar a FOG.
- **Opções**: `start:fog ... --kafka=<host:porta,...>` e `start:ingest [--kafka=<host:porta,...>] [--group=<nome>]`. O padrão é `127.0.0.1:9092`.
- **Tópico**: criado automaticamente pela FOG ou pela ingestão, com 3 partições e fator de replicação 1 (adequado a um broker único de teste).

## Regras de anomalia

Os limites ficam em `LIMITS`, no arquivo `src/anomaly-service/limits.ts`:

```ts
export const LIMITS: Limits = {
  temperature: { max: 35 },
  humidity: { min: 30 },
  rainfall: { max: 40 },
}
```

Cada grandeza aceita `min`, `max` ou os dois. Uma grandeza sem limite nunca gera alerta. Para alertar sobre o vento, por exemplo, acrescente `wind: { max: 60 },`.

As opções `--max` e `--min` são opcionais e sobrescrevem só as grandezas informadas, sem alterar o código. O teste e2e usa esse recurso para forçar alertas:

```bash
pnpm run start:anomaly --port=4100 --max=temperature:0
```

A FOG preserva `plot_address` do registro do gateway enquanto aguarda a resposta gRPC; assim um alerta identifica o talhão mesmo que vários gateways e talhões sejam analisados simultaneamente. A FOG se conecta ao gateway, nunca o contrário. Novas conexões recebem somente registros futuros; não há replay após desconexão.

## Contratos e máquinas diferentes

As leituras usam o contrato de `src/sensors/protocol.ts`: um horário e um mapa `measurements` de grandeza para `{ value, unit }`. A lista `SENSORS` em `src/sensors/sensors.ts` define as grandezas, unidades e faixas simuladas.

Para incluir uma nova grandeza, por exemplo vento, acrescente uma linha a `SENSORS`:

```ts
{ metric: 'wind', unit: 'km/h', min: 0, max: 80, step: 5 },
```

Gateway, serviço de médias, SQLite e FOG tratam qualquer grandeza sem alteração. Para gerar alertas, acrescente um limite em `LIMITS` (`src/anomaly-service/limits.ts`), como `wind: { max: 60 }`.

O SQLite do gateway guarda uma linha por talhão, janela e grandeza (`metric`, `value`, `unit`, `sample_count`). O gateway transmite cada linha como um JSON por linha à FOG, que chama `AnomalyService.Check` (`proto/anomalies.proto`) para cada média; o serviço de médias usa `proto/averages.proto`, que recebe e devolve mapas por grandeza. Os `.proto` são carregados em tempo de execução por `src/common/grpc.ts`, sem geração de código; o caminho é resolvido com `fileURLToPath` e funciona em Windows, Linux e macOS. Bancos em `data/` criados por versões anteriores usam outro esquema; apague a pasta `data/` antes de executar.

Em máquinas diferentes, instale e compile `v3/` em cada uma. Abra a porta do Kafka (`9092`) para a FOG e para a ingestão (o `KAFKA_ADVERTISED_LISTENERS` do broker deve usar um endereço alcançável por eles), as portas TCP dos talhões (`5001`, `5002`) para o gateway, a porta TCP do gateway (`8080`) para a FOG, a porta gRPC das médias (`4000`) para o gateway e a porta gRPC de anomalias (`4100`) para a FOG. Use endereços completos:

```bash
# Gateway: talhões e serviço de médias remotos
pnpm run start:gateway --lots=192.168.1.21:5001,192.168.1.22:5002 --service=192.168.1.30:4000 --port=8080

# FOG: gateway e serviço de anomalias remotos
pnpm run start:fog --gateways=192.168.1.40:8080 --anomaly=192.168.1.50:4100
```

Os logs seguem `[Módulo::Client|Server][endereço] Mensagem`. Cada processo escreve em seu próprio stdout, mas todos usam o mesmo formatador. Como na v1, o fluxo dos sensores usa JSON diretamente por evento `data` para manter o exemplo acadêmico simples; o fluxo contínuo gateway–FOG usa linhas para delimitar mensagens TCP corretamente.
