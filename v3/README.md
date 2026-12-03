# Smart Farm — v3

A v3 parte da v2 e acrescenta duas peças à arquitetura: **atuadores**, que respondem às anomalias detectadas, e uma camada de **nuvem**, alimentada por um intermediário Kafka. O código atual ainda é igual ao da v2; as seções abaixo indicam o que já funciona e o que está em andamento.

## Arquitetura

| Camada | Papel | Componentes |
| --- | --- | --- |
| Edge | Baixa latência; opera mesmo sem internet | Talhões (sensores), gateways, serviço de médias |
| Fog | Coordenação regional e resposta operacional (servidor local) | FOG, serviço de anomalias, atuadores, intermediário Kafka |
| Cloud | Histórico e visualização | Ingestão de eventos, persistência, APIs, dashboard web e app móvel |

Fluxo:

1. Cada talhão é um servidor TCP que envia leituras ao gateway conectado.
2. O gateway pede as médias ao serviço gRPC de médias, grava-as no seu SQLite e as transmite à FOG por TCP.
3. A FOG chama o serviço gRPC de anomalias para cada média. Um alerta informa o endereço do gateway **e** o do talhão.
4. Uma anomalia aciona o atuador correspondente, por exemplo umidade baixa liga a irrigação. *(planejado)*
5. A FOG publica os eventos no intermediário Kafka, usando KafkaTS. *(em andamento)*
6. Na nuvem, a ingestão assina o tópico e grava os eventos; APIs expõem esses dados ao dashboard web e ao app móvel. *(planejado)*

| Componente | Estado |
| --- | --- |
| Talhões, gateways, serviço de médias, FOG, serviço de anomalias | Pronto (herdado da v2) |
| Intermediário Kafka (KafkaTS) | Em andamento |
| Atuadores | Planejado |
| Ingestão, persistência, APIs, dashboard e app | Planejado |

## Componentes e nomes

Cada componente usa o mesmo nome na pasta, no script, na flag que aponta para ele e nos logs:

| Componente | Pasta | Script | Flag que aponta para ele | Log |
| --- | --- | --- | --- | --- |
| Talhão | `src/plot` | `start:plot` | `--plots` (gateway) | `Plot` |
| Gateway | `src/gateway` | `start:gateway` | `--gateways` (FOG) | `Gateway` |
| Serviço de médias | `src/services/average` | `start:average` | `--average` (gateway) | `AverageService` |
| Serviço de anomalias | `src/services/anomaly` | `start:anomaly` | `--anomaly` (FOG) | `AnomalyService` |
| FOG | `src/fog` | `start:fog` | — | `Fog` |

## Executar localmente

Requer Node.js 24.15 ou superior. Execute `pnpm install` e `pnpm run build` dentro de `v3/`. Depois, em terminais separados:

```bash
pnpm run start:average --port=4000
pnpm run start:anomaly --port=4100
pnpm run start:plot --port=5001
pnpm run start:plot --port=5002
pnpm run start:gateway --plots=5001,5002 --average=4000 --port=8080 --window-ms=5000 --publish-ms=5000
pnpm run start:fog --gateways=8080 --anomaly=4100
```

O gateway tenta reconectar a talhões que ainda não subiram. Outro gateway pode usar `--plots=5003 --average=4000 --port=8081`; inclua `8081` em `--gateways=8080,8081` na FOG. Endereços sem host usam `127.0.0.1`.

Para testar o desenho completo com Docker Compose, execute `bash e2e/run.sh` dentro de `v3/`. O teste cobre o fluxo herdado da v2 e sobe 11 containers isolados: seis talhões (três por gateway), dois gateways, a FOG e os serviços de médias e anomalias. Confirma que cada SQLite contém apenas os três talhões do respectivo gateway e que a FOG registra seis alertas com gateway e talhão corretos. Os containers e a rede são removidos ao terminar.

`--window-ms` define quantos milissegundos anteriores a cada cálculo contam para a média; `--publish-ms` define a cadência do cálculo e da gravação. O servidor do gateway transmite novos registros do SQLite à FOG nessa mesma cadência. Uma janela sem leituras não gera registro. Janelas se sobrepõem quando `window-ms` é maior que `publish-ms`. O antigo `--batch-size` foi substituído por esses parâmetros temporais.

O comando `start:gateway` inicia cliente e servidor juntos. `--client-only` desliga o servidor; `--server-only` desliga o cliente. Nos dois casos, `--plots` seleciona o mesmo banco `data/gateway-<portas>.sqlite`; em modo cliente, `--average` é obrigatório. O servidor usa `--port=8080` por padrão. Para separar os papéis em dois processos, inicie ambos com a mesma lista de talhões, um com `--client-only` e outro com `--server-only`.

## Regras de anomalia

Os limites ficam em `LIMITS`, no arquivo `src/services/anomaly/limits.ts`:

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

As leituras usam o contrato de `src/plot/protocol.ts`: um horário e um mapa `measurements` de grandeza para `{ value, unit }`. A lista `SENSORS` em `src/plot/sensors.ts` define as grandezas, unidades e faixas simuladas.

Para incluir uma nova grandeza, por exemplo vento, acrescente uma linha a `SENSORS`:

```ts
{ metric: 'wind', unit: 'km/h', min: 0, max: 80, step: 5 },
```

Gateway, serviço de médias, SQLite e FOG tratam qualquer grandeza sem alteração. Para gerar alertas, acrescente um limite em `LIMITS` (`src/services/anomaly/limits.ts`), como `wind: { max: 60 }`.

O SQLite do gateway guarda uma linha por talhão, janela e grandeza (`metric`, `value`, `unit`, `sample_count`). O gateway transmite cada linha como um JSON por linha à FOG, que chama `AnomalyService.Check` (`proto/anomalies.proto`) para cada média; o serviço de médias usa `proto/averages.proto`, que recebe e devolve mapas por grandeza. Os `.proto` são carregados em tempo de execução por `src/common/grpc.ts`, sem geração de código; o caminho é resolvido com `fileURLToPath` e funciona em Windows, Linux e macOS. Bancos em `data/` criados por versões anteriores usam outro esquema; apague a pasta `data/` antes de executar.

Em máquinas diferentes, instale e compile `v3/` em cada uma. Abra as portas TCP dos talhões (`5001`, `5002`) para o gateway, a porta TCP do gateway (`8080`) para a FOG, a porta gRPC das médias (`4000`) para o gateway e a porta gRPC de anomalias (`4100`) para a FOG. Use endereços completos:

```bash
# Gateway: talhões e serviço de médias remotos
pnpm run start:gateway --plots=192.168.1.21:5001,192.168.1.22:5002 --average=192.168.1.30:4000 --port=8080

# FOG: gateway e serviço de anomalias remotos
pnpm run start:fog --gateways=192.168.1.40:8080 --anomaly=192.168.1.50:4100
```

Os logs seguem `[Módulo::Client|Server][endereço] Mensagem`. Cada processo escreve em seu próprio stdout, mas todos usam o mesmo formatador. O gateway registra cada média gravada no SQLite com o `id` da linha, a grandeza, o valor e a quantidade de amostras:

```
[Gateway::Client][127.0.0.1:5001] Média #15 gravada: rainfall = 19.27mm/h (5 amostras)
```

Como na v1, o fluxo dos sensores usa JSON diretamente por evento `data` para manter o exemplo acadêmico simples; o fluxo contínuo gateway–FOG usa linhas para delimitar mensagens TCP corretamente.
