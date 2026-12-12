# Sistemas Distribuídos

Projeto acadêmico de monitoramento de talhões, desenvolvido por Caio H Perlin e Caio R Loyer. Sensores simulados produzem leituras de temperatura, umidade e chuva; gateways solicitam médias a um serviço e armazenam os resultados em SQLite; uma FOG detecta anomalias. A v3 acrescenta atuadores e uma camada de nuvem alimentada por Kafka.

O repositório passa a reunir versões independentes do projeto para acompanhar sua evolução e comparar diferentes componentes e formas de comunicação.

| Pasta | Objetivo | Estado atual |
| --- | --- | --- |
| [`v1/`](v1/README.md) | Preservar a implementação de referência com sockets TCP e JSON. | Contém o projeto existente antes da reorganização. |
| [`v2/`](v2/README.md) | Demonstrar o fluxo talhões → gateways → FOG. | Médias e anomalias usam gRPC/Protobuf; a FOG identifica o talhão que gerou cada alerta. |
| [`v3/`](v3/README.md) | Fechar o ciclo edge → fog → cloud. | Atuadores reagem às anomalias segundo as regras do serviço de anomalias; a FOG publica anomalias e acionamentos num intermediário Kafka consumido pela nuvem (ingestão, persistência, API REST e dashboard web; app móvel planejado). |

Cada versão possui seu próprio código-fonte, `package.json`, arquivos de lock, configuração TypeScript, `.gitignore`, configuração de formatação e README com instruções de execução. O histórico Git permanece único, na raiz do repositório.

## Executar uma versão

É necessário Node.js 22.13 ou superior. Entre na pasta da versão desejada antes de instalar dependências, compilar ou iniciar os processos:

```bash
cd v1 # ou: cd v2, cd v3
npm install
npm run build
```

Em terminais separados, sempre dentro da mesma pasta de versão, inicie o serviço de médias, um talhão e um gateway. Na `v1/`:

```bash
npm run start:microservice -- --port=4000
npm run start:plots -- --port=5001
npm run start:gateway -- --service=4000 --lots=5001
```

Na `v2/` e na `v3/`, os nomes seguem o componente, e o serviço de anomalias e a FOG completam o fluxo:

```bash
npm run start:average -- --port=4000
npm run start:anomaly -- --port=4100
npm run start:plot -- --port=5001
npm run start:gateway -- --plots=5001
npm run start:fog -- --gateways=8080 --anomaly=4100
```

Consulte o README de cada versão para parâmetros e exemplos em máquinas diferentes. Use portas distintas se executar mais de uma versão simultaneamente.

## Desenvolvimento e registros locais

`v1/` permanece como referência TCP/JSON; a arquitetura com FOG e gRPC está em `v2/`; atuadores, Kafka e nuvem são desenvolvidos em `v3/`. O teste `bash e2e/run.sh`, executado dentro de `v2/` ou `v3/`, usa Docker Compose para subir dois gateways, três talhões por gateway, a FOG e os dois serviços. Ele verifica os seis talhões nos SQLite corretos e nos alertas da FOG.

Dependências (`node_modules/`), arquivos compilados (`dist/`) e dados locais (`data/`) pertencem a cada versão e continuam ignorados pelo Git. Os arquivos locais já existentes, incluindo os cenários Docker, relatórios, bancos e documentos dos achados em `data/network-scenario/`, foram preservados em `v1/` e copiados para `v2/`. Os registros históricos mantêm os caminhos e comandos capturados na ocasião; para executar novamente, use os caminhos dentro da versão escolhida.

As configurações de ferramentas do ambiente permanecem na raiz, junto ao diretório Git. Não é necessário criar outro repositório dentro de cada versão.

## Adicionar usuário ao grupo docker no linux mint do laboratório

```bash
sudo gpasswd -a $USER docker
```
