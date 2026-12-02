# Contexto meteorológico das detecções — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans task-by-task.

**Goal:** Remover áreas rejeitadas pelo usuário e tornar cada detecção investigável com contexto meteorológico real.
**Architecture:** Python preserva respostas GFS e publica JSON de contexto por detecção; React valida e associa ID/coordenadas/passagem antes de mostrar. Monitor e histórico compartilham componente.
**Tech Stack:** Python 3.13, React/TypeScript/Zod, pytest/Vitest/Playwright existentes.
**Spec:** docs/superpowers/specs/2026-12-01-detection-weather-design.md

## Global Constraints

- Detecção orbital não confirma incêndio; GFS é model_estimate.
- Preservar brutos, modelos e resultados de pesquisa; meteorologia contextual não reavalia modelos.
- Horário da passagem diferente de validade horária e primeira obtenção; null nunca vira zero.

## Review Focus

- Troca rápida entre pontos não mantém meteorologia de outro ID.
- Séries nunca avançam além da hora anterior/igual à passagem.
- Unidades incorretas/chuva incompleta são inválidas/indefinidas.
- Erro meteorológico não impede consulta das detecções.
- Links antigos FireOps caem no monitor; duas áreas apenas.

## 1. Coleta e evidência

- [x] Testar normalize(payload,detection) com 25 horas e hora UTC truncada, chuva24h, null, unidades, duplicatas e coordenadas divergentes; verificar RED.
- [x] Implementar research/foresttwin_study/point_weather.py, cache content-addressed, exportação atômica public/weather/detections.json, --watch para detectar novos IDs de public/live/inpe.json; verificar GREEN e coleta real dos 85 pontos históricos.
- [x] Contrato v1: envelope schema_version=foresttwin.detection-weather.v1, data_origin=external, kind=model_estimate, model=gfs_global, generated_at, records. Cada registro: detection_id, latitude, longitude, observed_at, hour_at, status=available|partial|unavailable, source_url, sha256 nullable, retrieved_at, grid_latitude/grid_longitude nullable, error nullable, series com até 25 objetos {at,temperature_c,humidity_pct,wind_kmh,wind_direction_deg,precipitation_mm}, valores nullable. available exige 25 horas completas; partial algum valor válido; unavailable nenhum. Série começa hour_at-24h, termina hour_at.

## 2. Interface

- [x] Testar remoção de opções/rotas antigas e desassociação de estados; verificar RED.
- [x] Simplificar App.tsx e StudyWorkspace.tsx, remover componentes/controles do relatório/apresentação e testes obsoletos. Não apagar artefatos públicos.
- [x] Testar componente de meteorologia com ponto correto, troca, null, erro/retry e CSV; verificar RED.
- [x] Criar contrato/loader e DetectionWeather.tsx compartilhado com gráfico SVG de temperatura/umidade, chuva24h, descrição numérica, fonte/hash recolhidos e CSV; associar em StudyWorkspace/LiveMonitor, verificar GREEN.

## 3. Verificação e continuidade

- [x] Playwright: duas áreas, ponto histórico real com meteorologia, filtros, seleção real via mapa, mobile, fonte indisponível sem bloquear mapa; retirar jornadas exclusivas do FireOps/apresentação.
- [x] pytest, Vitest, typecheck/lint/build; revisão independente e QA visual.
- [x] Atualizar memória/ADR/README, iniciar coletor --watch local e confirmar link.


## Registro de execução

- Coleta real:85/85contextos disponíveis;2125registros horários/10625valores. Revisor independente recompôs todos contra os brutos/hash sem divergência.
- Verificação:149testes frontend;167Python;9jornadas Playwright. Lint, TypeScript e build aprovados. Após ajuste de rolagem para exibir os cards no celular,32testes relacionados e9jornadas passaram novamente.
- Fonte/identidade/tempos/ausências, downloadCSV e clique no marcador real foram exercitados; meteorologia de passagem incompatível não é reutilizada. Capturas desktop/celular inspecionadas.
- Coletor point_weather --watch iniciado no ambiente local, intervalo120s,85/85available. Link http://127.0.0.1:5173/?view=study respondeuHTTP200.
- Decisão: preservar código legado de contratos e dados científicos, retirando somente o acesso/componentes rejeitados da interface. Desvio de navegação é reversível via nova instrução do usuário.
- Decisão: snapshot público rola com recorte liveatual, mas brutos e metadados antigos ficam preservados; partial/unavailable são tentados novamente após6h para evitar chamadas repetidas à fonte.
