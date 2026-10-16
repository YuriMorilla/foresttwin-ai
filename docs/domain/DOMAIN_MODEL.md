# Modelo de domínio — MVP FireOps e Estudo MS

Autoridade: `PROJECT_MEMORY.md`, especialmente seções 4, 5, 10, 16 e 22. O quadro inicial mapeia essa semântica ao contrato operacional demonstrativo **implementado** em `src/domain/operationalMap.ts`; a seção seguinte descreve a pesquisa municipal separada.

| Conceito | Significado | Representação nesta fatia |
| --- | --- | --- |
| Observation | Medição, registro recebido ou detecção por fonte | `FireDetection`, leitura `sensor` e nota de `history`, com tempos, qualidade e origem. Uma detecção orbital é `orbital_unconfirmed`. |
| Feature | Transformação de dados para modelo | Ausente; não há pipeline de features. |
| Prediction | Estimativa ou probabilidade de modelo | Ausente; `FireDanger` do cenário é uma classificação fictícia, não previsão validada. |
| FireDanger | Condições ambientais favoráveis ao fogo | `dangers[]` por talhão, separado da detecção e da prioridade. |
| IgnitionRisk / FireExposure / Vulnerability | Probabilidade de ignição, exposição a fogo observado e suscetibilidade do ativo | Conceitos planejados, sem cálculo implementado nesta fatia. |
| DecisionPriority | Resultado de política operacional | `priorities[]`, com `policy_version`, `reason_codes`, qualidade e distância da detecção associada quando presente. É demonstrativa. |
| Alert | Persistência de decisão operacional | Ausente. Prioridade visual não cria alerta. |
| Decision / Action / Outcome | Escolha de política, ação autorizada e resultado posterior | Fluxos operacionais ausentes. `history.kind=demonstration_note` é apenas nota fictícia, não ação nem outcome validado. |

`OBSERVATION != FEATURE != PREDICTION != DECISION`. Um ponto orbital não confirma incêndio, área queimada, dano ou ocorrência de campo. A UI deve chamá-lo “detecção orbital não confirmada”. FireDanger classifica condições, enquanto DecisionPriority expressa uma política provisória; os dois não são intercambiáveis. Qualidade insuficiente resulta em “dados insuficientes”, sem prioridade calculada artificialmente. `reason_codes` são códigos e textos estáveis do cenário, sem alegação SHAP.

## Contrato separado do Estudo MS

O quadro anterior descreve o MVP operacional demonstrativo. A pesquisa implementada tem `StudySnapshot`/`StudyEvaluation` em `src/study/studySchema.ts`, sem reutilizar `OperationalMap`. Observation são pontos INPE `orbital_unconfirmed`, `external`, associados a município IBGE versionado. Feature são calendário e área/centroide da malha 2019 disponível antes de 2021; não há feature derivada de focos com disponibilidade histórica desconhecida. Prediction são baseline mensal e regressão logística municipal para `label_fire_detection_72h` em `(t,t+72h]`, corte diário UTC. Esse target específico não é o target inicial de produto de t+1h a t+72h.

Métricas agregadas não são DecisionPriority; limiar F1 e seleção top-5 estaduais são políticas experimentais, sem Alert, Action ou Outcome de campo. O modelo não superou baseline espacial, G2 não foi atingido e o ranking não seleciona município reservado; preservar métricas nulas e resultados desfavoráveis. Dados externos não equivalem a incêndio confirmado, área queimada ou dano.

O mapa usa IBGE 2023 e 85 focos regionais 2025, separados do painel científico em malha 2019. Geometrias de exibição são simplificadas em projeção; associação/área usam originais. `observed_at` é passagem; `available_at=ingested_at` é primeira obtenção completa; `as_of` é contexto de obtenção. Os JSONs validam `observed_at <= available_at <= as_of` e precisam compartilhar `build_id`. Fonte, hash, versões, divergências e incerteza permanecem auditáveis. O histórico não é replay operacional. O [dicionário do estudo](../research/INPE_MS_STUDY.md) detalha cada campo, recorte, partição e limitação.

## Tempo, espaço e proveniência do contrato operacional

A resposta tem `as_of`; observações aplicáveis têm `observed_at`, `available_at` e `ingested_at`. O parser exige `observed_at <= available_at <= as_of`. O contrato não impõe ordem adicional a `ingested_at`. Geometrias guardam `version`, `valid_from`, `valid_to`, `srid: 4326` e `area_m2`; a geometria exibida deve satisfazer `valid_from <= as_of < valid_to`, com `valid_to=null` para validade aberta. IDs de talhões e detecções são únicos, e referências de perigo, prioridade, histórico e detecção associada devem existir na resposta. Cada talhão pertence à fazenda da resposta; no modo HTTP, a fazenda da resposta deve coincidir com a solicitada. Distância ao polígono é dada em metros por projeção UTM adequada ao cenário (zero para ponto interno); graus de longitude/latitude nunca são usados como metros. O cenário não altera silenciosamente versões de geometria nem histórico.

`data_origin` é obrigatório no envelope e em cada registro do contrato: `simulated` ou `external`. O cenário local usa `simulated` em todos os registros. Uma resposta HTTP pode conter origens mistas; o rótulo agregado e os símbolos do mapa deixam isso explícito. Origem externa informa proveniência declarada no contrato, **não** confirmação ou validação de campo.

O contrato HTTP de versão 1.0 é somente de leitura: `GET /v1/operational-map` com `farm_id` e `period_hours`. Autenticação, isolamento por tenant, labels científicos de produto por talhão, ações e outcomes reais pertencem a fatias futuras; a pesquisa municipal é a fatia separada descrita acima.
