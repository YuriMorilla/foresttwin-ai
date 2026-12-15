# Arquitetura implementada — ForestTwin AI

## Interface ativa — dezembro de2026

ADR0006 substituiu a navegação antiga, e a ADR0008 removeu do branch ativo o código legado do FireOps (cenário demonstrativo, `FireOpsGateway`, adaptador HTTP, mapa operacional e painéis), preservado sem alterações no branch `legacy/fireops` (commit `f88951f`). Desde a ADR0010, `App` monta três áreas (`src/app/routes.ts`): **Mapa** (`?view=map&period=24h|7d|30d|2025`, `features/map/MapArea`), que usa o bundle histórico em 2025 e os snapshots do monitor nos períodos recentes; **Previsão** (`?view=forecast`, `features/forecast/ForecastArea`); e **Decisão** (`?view=decision`, `features/decision/DecisionArea`), que inclui a demonstração simulada (`data_origin=simulated`). Links antigos `study`, `live`, `operations` e `twin` são redirecionados.

`point_weather` consome identidades/coordenadas/passagens dos JSONs INPE histórico e recente, obtém GFS em cada ponto, preserva bruto/primeira obtenção/SHA-256 e publica `public/weather/detections.json` atomicamente. `--watch` verifica novos pontos a cada120s. Snapshot público inclui85históricos e IDs do live atual; brutos/cache/versionamentos dos expirados permanecem no disco. `DetectionWeather` valida contrato Zod e associação exata ID/coordenadas/passagem antes de exibir série de25registros horários, valores na hora UTC truncada, chuva24h, origem e CSV. Source grid é estimativa, não estação. Falha/pendência não bloqueia mapa; UI apenas relê o snapshot, não consulta banco nem dispara ingestão. Contexto não modifica modelos de previsão.

## Extensão regional de novembro de 2026

Conforme ADR0003, três comandos Python independentes acrescentam coleta pública: `live` (INPE10min com tentativas/brutos/versionamento em SQLite), `weather_recent` (consulta INMET recente) e `silviculture` (máscara visual MapBiomas). O frontend lê snapshots próprios validados. `Monitor regional` apresenta mapa municipal com pontos atuais, contexto de silvicultura2025, atualização/cobertura e diário local exportável. Os workers dependem de processos locais contínuos, sem implantação externa.

`weather` gera avaliação exploratória INMET/INPE2025, incluindo três modelos, cobertura, erros, agrupamentos de janelas, orçamento e incerteza pareada. O Estudo MS original permanece congelado. O protocolo prospectivo2027 exige captura futura e congelamento auditável. Relatórios específicos ficam em `docs/research/`.

`PROJECT_MEMORY.md` é a fonte canônica (seções 22 e 24). Este documento descreve o **código presente** no MVP web e no Estudo MS, sem antecipar a implementação do monólito modular planejado.

## Fluxo atual

```text
App (React, MUI)
  → StudyWorkspace / StudyMap          ← public/study/*.json, public/weather/*.json (Zod)
  → LiveMonitor / ForecastPanel        ← snapshots dos coletores Python (Zod)
  → TwinWorkspace (lazy)               ← cenário local simulado
```

O frontend só lê JSON estático validado por Zod; não acessa banco, não dispara ingestão e não usa variáveis `VITE_*`. A futura rota HTTP operacional (`GET /v1/operational-map`, PROJECT_MEMORY §9) volta a ser trabalho planejado: o contrato e o adaptador anteriores podem ser recuperados do branch `legacy/fireops` como ponto de partida, mas não fazem parte da interface ativa.

## Fatia implementada de pesquisa INPE/MS

Conforme ADR 0002, `research/foresttwin_study` executa `sources → observations → geography → dataset → evaluation → export`, orquestrado por `python -m foresttwin_study build --repo-root .`. Python 3.13 e dependências são travados em `research/uv.lock`. Há sete arquivos oficiais: INPE 2021–2025 e IBGE MS 2019/2023. O ano 2024 só integra fonte/auditoria, sem painel/ajuste. Brutos imutáveis e manifesto append-only ficam em `research/data/raw/`; builds completos em `research/data/builds/<build_id>/`, ambos ignorados pelo Git.

A malha 2019 fornece labels municipais e features estáticas publicadas antes do treino; a malha 2023 fornece cinco polígonos regionais de exibição e associação dos 85 pontos de 2025. Associações e áreas usam geometria original; simplificação de 100 m só afeta display. Treino/validação excluem Três Lagoas e a união de seus vizinhos em ambas as versões. Calendário e geografia entram no modelo; focos históricos só entram como labels. O target municipal é (t,t+72h], diário UTC. A avaliação preserva resultados temporal e espacial separados, inclusive G2 não atingido.

O CLI valida tudo em staging e publica o diretório completo `public/study/`, com `ms-2025.json`, `evaluation-2025.json` e `manifest.json`. Hashes/versionamento distinguem entrada, conteúdo e bytes finais. Versões anteriores de brutos/relatórios são preservadas. A troca de diretório no Windows pode ter breve ausência; não é recuperação garantida de queda de energia.

`loadStudy` lê os dois JSONs, aplica schemas próprios Zod (`StudySnapshot` e `StudyEvaluation`), verifica `build_id`, fontes e recorte. Erros HTTP/contrato/versão permanecem indisponíveis. `StudyWorkspace`/`StudyMap` mostram histórico, filtros de passagem UTC, seleção, proveniência e método/resultados, sem `OperationalMap`, fazenda, talhão, FireDanger ou prioridade operacional. `as_of` do snapshot é contexto de obtenção; disponibilidade histórica por linha é desconhecida. Esse fluxo é de leitura pública, sem API/backend/banco ou garantias de tenancy.

Reprodução, dicionário, hashes, métricas e rollback: [estudo](docs/research/INPE_MS_STUDY.md) e [ADR 0002](docs/adr/0002-inpe-ms-research-slice.md). A CI verifica uv lock e testes científicos com fixtures, além dos quatro gates frontend; Playwright e build oficial são gates locais documentados.

## Evolução planejada

O monólito modular, API, workers, persistência PostGIS, ingestão operacional idempotente, tenancy, auditoria operacional e modelos de produto são arquitetura **planejada** em `PROJECT_MEMORY.md`, não componentes desta entrega. A próxima fatia operacional deve fornecer a rota HTTP com autenticação, autorização e origem temporal auditável, com um gateway validado como limite do frontend (o desenho anterior está no branch `legacy/fireops`). Alterações em semântica, stack, segurança, tenancy, targets ou claims exigem ADR e atualização da memória canônica.
