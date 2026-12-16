# Operação e detalhes do ForestTwin AI

Detalhes que saíram do README. As regras semânticas não mudaram: detecção orbital não confirma incêndio, dano ou área queimada; dado simulado não é validação de campo.

## Abrir a aplicação

Abra http://127.0.0.1:5173/ para o **Mapa** com os dados públicos de 2025; a barra acima do mapa troca o período (24 h, 7 dias, 30 dias) e liga camadas. Use **Decisão** no cabeçalho para a demonstração com telemetria simulada e as vistorias de pegamento do talhão fictício. O endereço `/?view=decision#twin-inspections` (ou o antigo `/?view=twin#twin-inspections`) abre diretamente as vistorias. Registros inseridos na demonstração ficam no armazenamento do navegador, por endereço e porta.

As áreas técnicas continuam em `/?view=live` (Monitor) e `/?view=forecast` (Previsão). A URL antiga `/?view=operations` abre o Monitor. Emissões com horizonte encerrado ficam disponíveis no JSON de pesquisa.

Para abrir o ZIP de visualização no Windows, extraia todos os arquivos e execute `Abrir-Apresentacao.cmd` com o Node.js instalado. O lançador abre o Mapa em http://127.0.0.1:4183/. O ZIP contém o build estático e os dados já publicados na cópia usada para gerá-lo. A coleta exige a cópia com código-fonte e os processos descritos abaixo.

## Snapshots dos coletores

Os coletores publicam em `public/runtime/`, fora do Git (ADR 0008 §3). Sem coletor, Monitor e Previsão mostram que nenhum snapshot foi publicado; isso não significa ausência de fogo. Para uma demonstração local com os últimos snapshots reais versionados como fixtures (`tests/fixtures/runtime/`), execute `pnpm runtime:fixtures`; o comando não sobrescreve snapshots já publicados e a interface mostra a idade dos dados. Os 85 contextos meteorológicos históricos continuam versionados em `public/weather/detections.json`.

## Explorar os pontos

No histórico há 85 detecções INPE do satélite de referência em 2025, com limites municipais IBGE2023. Filtre município e datas UTC; mapa, distribuição mensal e CSV usam o mesmo recorte. Selecione um ponto laranja no mapa ou na lista para consultar passagem, fonte, silvicultura e meteorologia da passagem.

O contexto meteorológico usa NOAA GFS via Open-Meteo, solicitado nas coordenadas da detecção: temperatura, umidade relativa, vento/direção e precipitação. A validade é a hora UTC truncada para baixo da passagem, explicitamente identificada. A série cobre as 24 horas anteriores e a hora da passagem; a chuva24h usa 24 acumulados horários anteriores completos. Ausência permanece indisponível/null, nunca chuva zero inventada. Estimativas de grade não são medições de estação no pixel nem explicação causal do fogo. Fonte, coordenadas retornadas, primeira obtenção e SHA-256 estão nos detalhes; há exportação CSV do contexto.

A máscara MapBiomas classe9/2025 é verde e tem amostragem aproximada de72m. Ative a camada na legenda do mapa para carregá-la. A máscara representa cobertura do solo em escala regional. Pontos laranja representam detecções orbitais, sempre não confirmadas. **Ver toda a região** restaura o enquadramento.

## Atualizações reais

Instale as dependências científicas:

```powershell
uv sync --project research --locked --python 3.13
```

O monitor combina `public/runtime/inpe.json` (contrato atual de até 24h) com `public/runtime/inpe-30d.json` (janela recente independente, com cobertura por lote). O seletor usa a **hora de passagem**; a cobertura informa separadamente quantos arquivos de dez minutos foram obtidos. Janelas incompletas são parciais, nunca preenchidas com zeros.

Em terminais separados, mantenha frontend e estes processos:

```powershell
pnpm monitor:forecast
pnpm monitor:point-weather
```

`monitor:forecast` coleta INPE/GFS a cada10min, emite uma previsão experimental por município/hora e apura desfechos posteriormente. SQLite local preserva previsões, entradas e revisões. Alternativamente, `monitor:inpe` e `monitor:inmet` executam os coletores separadamente.

`monitor:point-weather` verifica a cada120s os pontos históricos e os novos registros do monitor, preserva respostas brutas com hash em `research/data/detection-weather/` e publica `public/weather/detections.json` (recorte histórico, só quando muda) e `public/runtime/detection-weather.json` (pontos ao vivo) atomicamente. Uma nova detecção pode ficar com contexto pendente até o coletor processá-la. O botão de nova consulta no navegador relê o snapshot; não inicia ingestão remota. Sem processos/computador ligados não há coleta contínua. Dados históricos já publicados podem ser visualizados apenas com o frontend.

Para a coleta INPE realmente avançar, mantenha também este processo em execução (um terminal separado):

```powershell
pnpm monitor:inpe
```

O coletor atualiza o snapshot de 24h e deriva o JSON de até 30 dias do SQLite local; cada ciclo consulta apenas os lotes recentes e lacunas, não refaz 30 dias de downloads. `Recarregar dados publicados` no navegador só relê os arquivos existentes. Se for necessário buscar explicitamente lotes antigos para ampliar a cobertura, execute uma única vez `uv run --project research --locked python -m foresttwin_study.live --repo-root . --backfill-days 7` ou substitua por `30`. O backfill é limitado, separado da operação contínua e não pode ser combinado com `--watch`.

Para reconstruir o contexto uma vez, execute `pnpm research:point-weather`. O histórico utiliza o arquivo de previsões GFS; registros recentes usam a API GFS recente. Essa consulta descritiva não modifica features, coeficientes ou avaliações dos modelos existentes.

No monitor, as abas **Meteorologia** e **Coleta e fontes** mostram as cinco sedes municipais, estações INMET, cobertura e estado das fontes independentemente. GFS atual é estimativa em ponto de referência, não média municipal. Resposta INMET vazia é indisponibilidade. O diário de revisão é local ao navegador, com identidade autodeclarada; não é confirmação independente em campo.

### Risco por célula de plantio

```powershell
pnpm monitor:cells
```

Emite uma vez a estimativa do dia por célula de 1 km e grava `public/runtime/cell-risk.json`. O conjunto exportado hoje é paisagem (ADR 0016), que não usa os focos do INPE; se o conjunto exportado usar focos vizinhos, a emissão precisa do snapshot INPE de 30 dias cobrindo as últimas 72 h (`pnpm monitor:inpe`), e sem ele as células se abstêm e a área Decisão diz qual fonte faltou. Chuva ERA5 e cenas Sentinel-2 são buscadas a cada emissão, com cache em `research/data/cells/live/`. O VIIRS do FIRMS só é consultado se a variável de ambiente `FIRMS_MAP_KEY` existir e não entra no modelo.

### Áreas urbanas e células fora das cidades

```powershell
pnpm research:urban
uv run --project research --locked python -m foresttwin_study.cells.collect --repo-root . --exclude-urban-only
```

O primeiro junta IBGE Áreas Urbanizadas 2019 e OSM residencial (do cache da coleta por célula) e publica `public/study/urban.geojson` com o hash em `public/study/urban.json`. O segundo tira da coleta existente as células com mais de 5% de área urbanizada e guarda a versão anterior em `research/data/builds/`. Depois rode `pnpm research:cells:train` e `pnpm decision:plan` (ADR 0016).

### Coleta em horários fixos

```powershell
pnpm collect:schedule
```

Roda os coletores em horários fixos de Campo Grande (INPE, meteorologia/previsão e contexto das detecções a cada 10 min; células às 00:20) e grava o resultado de cada execução em `public/runtime/collection-status.json`. `pnpm collect:status` mostra esse arquivo. Uma execução avulsa: `uv run --project research --locked python -m foresttwin_study.schedule --repo-root . run inpe`. Para não depender de um terminal aberto, rode você mesmo `powershell -ExecutionPolicy Bypass -File scripts/register-collection-tasks.ps1` (registra tarefas no Agendador do Windows; `-Remove` as apaga). Uma falha não apaga snapshots; o cabeçalho mostra "coleta falhou" com hora e mensagem.

### Coletar tudo uma vez agora

```powershell
pnpm collect:now
```

Roda cada coletor do agendador uma vez, em ordem (INPE, meteorologia e previsão, contexto das detecções, VIIRS, ano corrente, contexto do ano, células), mostra uma linha por fonte (`ok`, `falhou` ou `expirou`, duração e erro) e grava cada resultado em `public/runtime/collection-status.json`. Uma falha não interrompe as outras; o comando termina com erro se alguma falhar. Para rodar só algumas: `pnpm collect:now --jobs inpe,forecast`. É o comando que o cartão "Coleta parada" da Previsão oferece para copiar (ADR 0018). Sem `FIRMS_MAP_KEY`, a fonte VIIRS falha e as demais seguem. Os jobs diários (ano corrente, contexto do ano e células) podem levar vários minutos.

### Anos no Mapa (2021 a 2026)

```powershell
pnpm collect:year
```

Baixa os arquivos mensais do INPE de 2026 e os diários depois do último dia do mensal, filtra o satélite de referência AQUA_M-T nos cinco municípios e grava `public/runtime/inpe-2026.json` (fora do Git). Na primeira vez são algumas centenas de MB; depois só o mês corrente e os meses ainda não assentados (menos de 45 dias após o fim). O agendador roda isso todo dia às 06:40 (job `year`). Os anos fechados 2021–2024 estão versionados em `public/study/years/`; para refazê-los, `pnpm collect:years-archive`.

### Clima e silvicultura das detecções de outros anos

```powershell
pnpm collect:year-context
pnpm research:year-context
```

O primeiro gera o contexto das detecções de 2026 (`public/runtime/weather-2026.json`, com o hash em `public/runtime/weather-manifest.json`, fora do Git); o agendador roda isso todo dia às 07:10 (job `year_context`), depois do job `year`. O segundo refaz 2021–2024 (`public/study/years/weather-<ano>.json`, versionados, com o hash em `public/study/years/weather-manifest.json`) e também 2026; precisa de rasterio e pillow para amostrar as máscaras MapBiomas de 2020–2023. Clima: 25 horas até a hora UTC da passagem, ERA5 (arquivo Open-Meteo) nos períodos fechados e GFS (Open-Meteo) nos últimos 7 dias, que o ERA5 ainda não cobre. Silvicultura: distância à máscara MapBiomas classe 9 do ano anterior. Falha de consulta vira "indisponível" com o motivo, nunca zero (ADR 0017).

### Focos VIIRS (NASA FIRMS) no Mapa

```powershell
pnpm collect:viirs
```

Precisa da variável de ambiente `FIRMS_MAP_KEY` (chave gratuita em https://firms.modaps.eosdis.nasa.gov/api/map_key/). Baixa os focos VIIRS 375 m dos satélites Suomi NPP e NOAA-20 dos últimos 5 dias (máximo da API), guarda só os que caem nos cinco municípios e grava `public/runtime/firms-viirs.json` (fora do Git). O agendador roda isso a cada 30 minutos (job `viirs`). Sem chave, ou se a NASA falhar, o arquivo marca a fonte como indisponível e a barra do Mapa diz o que falta. A camada é só contexto: não entra no modelo nem na contagem do INPE (ADR 0015).

### Valor exposto e ações sob orçamento

```powershell
pnpm decision:plan
```

Lê `public/cells/grid.json`, `public/cells/season-2025.json` (gerado pelo treino por célula) e as premissas em `research/foresttwin_study/decision/assumptions.json`, resolve os cenários de orçamento com PuLP/CBC (cerca de 30 s) e grava `public/decision/plan.json`. Para trocar premissas, edite-as na área Decisão, use "Exportar premissas (JSON)", substitua o arquivo de premissas e rode o comando de novo; o recálculo no navegador é só uma aproximação gulosa.

### Ocorrências de campo e relatório

Na área Decisão, **Registro de ocorrências de campo** guarda relatos no navegador e exporta/importa CSV (`data,latitude,longitude,municipio,causa,area_ha,fonte,observacao,id_deteccao`). Relatos não entram no treino. **Relatório em PDF** abre `/?view=report&area=<código|all>&from=AAAA-MM-DD&to=AAAA-MM-DD`; use "Salvar como PDF" na janela de impressão.

## Pesquisa e limitações

Na aba **Previsão72h** do monitor, as probabilidades são experimentais para detecção orbital municipal, não ignição ou incêndio confirmado. O completo GFS/INPE não superou calendário/município em AP/Brier no teste exploratório2025; 86,19% das janelas selecionadas no limiar foram falsamente positivas. Janelas sobrepostas não são alertas/incidentes independentes. A validação prospectiva permanece pendente.

O estudo original em `public/study/` preserva teste temporal e espacial: melhora temporal, piora espacial e **G2 não atingido**. INMET exploratório melhora AP regional, mas piora Brier. Avaliações, fontes e protocolos continuam nos arquivos públicos e em `docs/research/`; foram retirados os controles de apresentação da interface. Arquivos históricos não provam disponibilidade individual no passado. Contextualizar tempo após uma detecção não valida previsão de fogo.

- [Estudo original, dicionário e hashes](research/INPE_MS_STUDY.md)
- [Meteorologia INMET exploratória](research/WEATHER_EXPERIMENT.md)
- [Previsão municipal contínua](research/CONTINUOUS_FORECAST.md)
- [Monitor INPE](research/LIVE_INPE.md)
- [Silvicultura](research/MAPBIOMAS_CONTEXT.md)
- [Risco por célula de plantio](research/CELL_RISK.md)
- [Arquivo histórico GFS — documentação do provedor](https://open-meteo.com/en/docs/historical-forecast-api)

`pnpm research:weather`, `pnpm research:forecast`, `pnpm research:silviculture`, `pnpm research:cells:collect` e `pnpm research:cells:train` reproduzem extensões. O original usa `uv run --project research --locked python -m foresttwin_study build --repo-root .`. Esses comandos consultam fontes externas e preservam brutos/versionamento; não são necessários para abrir os bundles existentes.

## Verificação e segurança

```powershell
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm check:bundle
pnpm exec playwright test
uv run --project research --locked ruff check research
uv run --project research --locked pytest research/tests -q
```

A interface lê JSON validado e não acessa o SQLite diretamente. Não há autenticação corporativa, RLS, tenancy, despacho, entrega externa de alertas ou prontidão para produção. Dados privados/credenciais não devem entrar no frontend. Antes de mudar semântica, leia `PROJECT_MEMORY.md`, `ARCHITECTURE.md`, `SECURITY.md`, `docs/domain/DOMAIN_MODEL.md` e as ADRs em `docs/adr/`.
