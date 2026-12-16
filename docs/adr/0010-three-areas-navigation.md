# ADR 0010 — Três áreas: Mapa, Previsão e Decisão

- Estado: aceita
- Data: 2026-12-15
- Substitui em parte: ADR 0006 (duas áreas) e a navegação de quatro áreas da ADR 0009

## Contexto

A interface tinha quatro áreas: Histórico, Monitor, Previsão e Laboratório. Histórico e Monitor mostravam a mesma coisa, detecções INPE no mapa, só que em períodos diferentes. O Laboratório misturava telemetria simulada com três telas de dado real. O usuário pediu (fase 2, Bloco A) que cada área responda a uma pergunta.

## Decisão

| Área | Pergunta | Conteúdo |
|---|---|---|
| Mapa (`?view=map&period=…`) | O que aconteceu e o que está acontecendo? | Seletor de período (24 h, 7 dias, 30 dias, 2025), camadas ligáveis (detecções, clima, plantios), painel lateral |
| Previsão (`?view=forecast`) | O que pode acontecer nas próximas 72 h? | Mapa por município com cinco níveis fixos de chance de detecção orbital, painel de previsões, estudo v1/v2 |
| Decisão (`?view=decision`) | O que fazer com isso? | Risco por célula de plantio e valor exposto (estado vazio até existir estudo por célula) e a seção "Demonstração com dados simulados" |

- **Períodos.** 2025 usa o bundle histórico; 24 h, 7 e 30 dias usam os snapshots recentes do monitor. O período fica na URL e no histórico do navegador.
- **Camadas.** As escolhas valem para todos os períodos. Clima é a estimativa GFS nas cinco sedes municipais (cor de "estimativa de modelo"); em 2025 ela fica desligada e explicada, pois a meteorologia atual não descreve 2025 — cada detecção histórica continua trazendo seu próprio contexto. Plantios começa desligado em 2025 (máscara pesada) e ligado nos períodos recentes.
- **Previsão no mapa.** Níveis fixos (menos de 5%, 5–10%, 10–20%, 20–40%, 40% ou mais), com texto na legenda e porcentagem no painel; abstenção fica sem cor de risco. A área abre com a faixa "O modelo ainda não supera a referência de calendário".
- **Decisão.** A demonstração simulada mantém o selo "Dados simulados" fixo enquanto se rola por ela. Prioridades são apoio à decisão, não ordens operacionais.
- **URLs antigas.** `?view=study` → Mapa 2025 (preservando `detection`/`example`), `?view=live` e `?view=operations` → Mapa 7 dias, `?view=twin` → Decisão (preservando o `#twin-inspections`).

## Alternativas consideradas

1. Um único componente de mapa persistente entre períodos. Recusada por ora: Histórico e Monitor têm filtros, listas e diário próprios; juntá-los num só estado mudaria comportamento testado. A troca de período remonta o mapa, mas área, camadas e URL são uma só.
2. Manter o Laboratório como quarta área. Recusada: punha dado simulado no mesmo nível das telas de dado real.

## Consequências

- Nenhum dado, artefato ou texto de limitação foi removido. O seletor "Passagem do satélite" saiu do painel porque o período agora fica na barra acima do mapa.
- A Decisão mostra estado vazio para risco por célula até o estudo por célula existir; não há valor em R$ ou priorização antes disso.
- Capturas de referência passam a cobrir Mapa (2025 e 7 dias), Previsão e Decisão, com conjuntos separados para Windows e Linux. A CI compara o conjunto Linux.

## Rollback

Reverter o PR restaura as quatro áreas; as URLs antigas voltam a funcionar diretamente.
