# Arquitetura implementada — ForestTwin AI

## Interface ativa — dezembro de2026

ADR0006 substitui a navegação antiga: `App` monta somente Monitor regional ou Histórico de detecções. FireOps e relatório/apresentação foram retirados por instrução do usuário; links operations redirecionam ao monitor. Os módulos de demonstração/gateway descritos abaixo são legado preservado e não são montados pela interface ativa.

`point_weather` consome identidades/coordenadas/passagens dos JSONs INPE histórico e recente, obtém GFS em cada ponto, preserva bruto/primeira obtenção/SHA-256 e publica `public/weather/detections.json` atomicamente. `--watch` verifica novos pontos a cada120s. Snapshot público inclui85históricos e IDs do live atual; brutos/cache/versionamentos dos expirados permanecem no disco. `DetectionWeather` valida contrato Zod e associação exata ID/coordenadas/passagem antes de exibir série de25registros horários, valores na hora UTC truncada, chuva24h, origem e CSV. Source grid é estimativa, não estação. Falha/pendência não bloqueia mapa; UI apenas relê o snapshot, não consulta banco nem dispara ingestão. Contexto não modifica modelos de previsão.

## Extensão regional de novembro de 2026

Conforme ADR0003, três comandos Python independentes acrescentam coleta pública: `live` (INPE10min com tentativas/brutos/versionamento em SQLite), `weather_recent` (consulta INMET recente) e `silviculture` (máscara visual MapBiomas). O frontend lê snapshots próprios validados. `Monitor regional` apresenta mapa municipal com pontos atuais, contexto de silvicultura2025, atualização/cobertura e diário local exportável. Os workers dependem de processos locais contínuos, sem implantação externa.

`weather` gera avaliação exploratória INMET/INPE2025, incluindo três modelos, cobertura, erros, agrupamentos de janelas, orçamento e incerteza pareada. O Estudo MS original permanece congelado. O protocolo prospectivo2027 exige captura futura e congelamento auditável. Relatórios específicos ficam em `docs/research/`.

`PROJECT_MEMORY.md` é a fonte canônica (seções 22 e 24). Este documento descreve o **código presente** no MVP web e no Estudo MS, sem antecipar a implementação do monólito modular planejado.

## Fluxo atual

```text
App (React, TanStack Query)
  → FireOpsGateway.getOperationalMap({ farmId, periodHours })
      → createDemoGateway() → cenário fixo e fictício
      → createHttpGateway(baseUrl) → GET /v1/operational-map
  → parseOperationalMap (Zod, schema_version 1.0)
  → OperationsHud + PlotContextPanel + OperationalMapCanvas (MapLibre GL)
```

`src/app/App.tsx` seleciona o gateway uma vez pela presença de `VITE_FIREOPS_API_URL`. A ausência da URL seleciona modo demonstração; falhas do gateway HTTP permanecem erros. `src/gateway/useOperationalMap.ts` usa chave de consulta formada por `farmId` e `periodHours`, sem retry automático. O frontend não acessa banco de dados. A interface HTTP expõe somente `getOperationalMap(request)`; o serviço FastAPI é trabalho futuro.

## Contrato e apresentação

`src/domain/operationalMap.ts` define `OperationalMap` e `parseOperationalMap(input: unknown)`. A resposta inclui `schema_version`, `as_of`, `data_origin`, fazenda, `plots`, `detections`, `dangers`, `priorities`, `sensors` e `history`. Zod rejeita campos inesperados, coordenadas fora de faixa e observações para as quais `observed_at > available_at` ou `available_at > as_of`. Geometrias dos talhões têm GeoJSON WGS84, `srid: 4326`, versão, validade e `area_m2`; o parser exige `valid_from <= as_of < valid_to` quando há fim de validade. Ele também exige IDs únicos de talhões e detecções, vínculos válidos entre registros e pertencimento dos talhões à fazenda da resposta. O gateway HTTP exige que essa fazenda seja a solicitada. Cada coleção possui origem por registro, permitindo indicar dados externos, simulados ou mistos.

`src/demo/scenario.ts` é determinístico e fixa o `as_of`. `src/gateway/demoGateway.ts` devolve uma resposta validada, filtra observações pelo período e retorna resposta vazia para outra fazenda. A demonstração não simula atualização em tempo real. `src/domain/projectedGeometry.ts` e `src/geo/distance.ts` projetam a região fictícia para UTM 23S (`EPSG:32723`) antes de calcular área e distância em metros; a função de distância é limitada à região do cenário. O adaptador HTTP aceita `nearest_detection.distance_m` com `method: "projected_utm"` e `unit: "m"`; a UI exibe esse valor, sem recalcular distância em graus.

O mapa renderiza talhões coloridos por **FireDanger**, detecções e sensores como camadas distintas. Uma avaliação com qualidade insuficiente recebe a cor de “dados insuficientes”, independentemente do nível informado. A prioridade demonstrativa aparece na lista e no painel contextual. Em resposta de origens mistas, estilos e legenda distinguem registros simulados dos externos; no modo heatmap misto, só detecções externas entram no heatmap e as simuladas continuam como pontos. A imagem raster é contexto visual independente das observações operacionais. Quando falha, há aviso e estilo cartográfico simplificado.

## Fatia implementada de pesquisa INPE/MS

Conforme ADR 0002, `research/foresttwin_study` executa `sources → observations → geography → dataset → evaluation → export`, orquestrado por `python -m foresttwin_study build --repo-root .`. Python 3.13 e dependências são travados em `research/uv.lock`. Há sete arquivos oficiais: INPE 2021–2025 e IBGE MS 2019/2023. O ano 2024 só integra fonte/auditoria, sem painel/ajuste. Brutos imutáveis e manifesto append-only ficam em `research/data/raw/`; builds completos em `research/data/builds/<build_id>/`, ambos ignorados pelo Git.

A malha 2019 fornece labels municipais e features estáticas publicadas antes do treino; a malha 2023 fornece cinco polígonos regionais de exibição e associação dos 85 pontos de 2025. Associações e áreas usam geometria original; simplificação de 100 m só afeta display. Treino/validação excluem Três Lagoas e a união de seus vizinhos em ambas as versões. Calendário e geografia entram no modelo; focos históricos só entram como labels. O target municipal é (t,t+72h], diário UTC. A avaliação preserva resultados temporal e espacial separados, inclusive G2 não atingido.

O CLI valida tudo em staging e publica o diretório completo `public/study/`, com `ms-2025.json`, `evaluation-2025.json` e `manifest.json`. Hashes/versionamento distinguem entrada, conteúdo e bytes finais. Versões anteriores de brutos/relatórios são preservadas. A troca de diretório no Windows pode ter breve ausência; não é recuperação garantida de queda de energia.

`App` oferece entrada explícita Estudo MS e mantém o estado do demo montado. `loadStudy` lê os dois JSONs, aplica schemas próprios Zod (`StudySnapshot` e `StudyEvaluation`), verifica `build_id`, fontes e recorte. Erros HTTP/contrato/versão permanecem indisponíveis. `StudyWorkspace`/`StudyMap` mostram histórico, filtros de passagem UTC, seleção, proveniência e método/resultados, sem `OperationalMap`, fazenda, talhão, FireDanger ou prioridade operacional. `as_of` do snapshot é contexto de obtenção; disponibilidade histórica por linha é desconhecida. Esse fluxo é de leitura pública, sem API/backend/banco ou garantias de tenancy.

Reprodução, dicionário, hashes, métricas e rollback: [estudo](docs/research/INPE_MS_STUDY.md) e [ADR 0002](docs/adr/0002-inpe-ms-research-slice.md). A CI verifica uv lock e testes científicos com fixtures, além dos quatro gates frontend; Playwright e build oficial são gates locais documentados.

## Evolução planejada

O monólito modular, API, workers, persistência PostGIS, ingestão operacional idempotente, tenancy, auditoria operacional e modelos de produto são arquitetura **planejada** em `PROJECT_MEMORY.md`, não componentes desta entrega. A próxima fatia deve fornecer a rota HTTP com autenticação, autorização e origem temporal auditável, mantendo `FireOpsGateway` como limite do frontend. Alterações em semântica, stack, segurança, tenancy, targets ou claims exigem ADR e atualização da memória canônica.
