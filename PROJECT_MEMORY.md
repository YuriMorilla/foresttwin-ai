# CONTEXTO MESTRE — FORESTTWIN AI

## 1. Visão geral

ForestTwin AI é uma plataforma web de inteligência operacional para florestas plantadas, inicialmente focada em operações de eucalipto.

Seu núcleo é um Digital Twin temporal, versionado e auditável por talhão. Esse Digital Twin não é uma representação 3D: ele é o estado computacional de cada ativo florestal ao longo do tempo, construído a partir de observações ambientais, dados geoespaciais, previsões, decisões e resultados operacionais.

O primeiro produto da plataforma é o ForestTwin FireOps.

A proposta do FireOps é transformar dados ambientais dispersos em uma visão operacional capaz de mostrar:

- quais talhões exigem atenção;
- por que eles exigem atenção;
- quais evidências sustentam essa prioridade;
- qual é a qualidade e a atualidade dos dados;
- qual protocolo humano deve ser considerado.

O produto é um sistema de apoio à decisão. Ele não substitui operadores, brigadas ou protocolos de campo.

## 2. Problema que o produto resolve

Empresas florestais possuem dados provenientes de diversas fontes:

- focos orbitais;
- meteorologia;
- previsões climáticas;
- sensores;
- imagens de satélite;
- polígonos de talhões;
- vias e acessos;
- aceiros;
- pontos de água;
- inventário e manejo;
- ocorrências e incidentes de campo.

Essas informações normalmente estão fragmentadas, possuem diferentes atrasos, níveis de qualidade e significados.

O ForestTwin organiza essas informações no contexto geográfico e temporal de cada talhão, permitindo que um operador identifique rapidamente ativos sob maior perigo ou exposição ao fogo.

## 3. Usuário principal

A persona principal é o coordenador de proteção florestal ou operador de uma central de monitoramento.

Seu trabalho central é:

“Quando o perigo aumenta ou um fogo é observado, identificar quais talhões merecem atenção, por quê e qual protocolo humano deve ser considerado.”

## 4. Princípio semântico fundamental

A regra mais importante do projeto é:

OBSERVATION != FEATURE != PREDICTION != DECISION

Os conceitos não podem ser misturados:

- Observation: algo medido, recebido ou detectado por uma fonte.
- Feature: transformação de dados usada por um modelo.
- Prediction: probabilidade, estimativa ou score produzido por um modelo.
- Decision: recomendação resultante de uma política operacional.
- Action: ação humana ou automatizada devidamente autorizada.
- Outcome: resultado posteriormente observado.

Um alerta também não é uma previsão. O alerta é a persistência de uma decisão operacional.

## 5. Semântica de fogo

O sistema separa obrigatoriamente as seguintes capacidades:

- FireDetection: fogo ou anomalia térmica observada por alguma fonte.
- FireDanger: condições ambientais favoráveis à ocorrência ou ao comportamento do fogo.
- IgnitionRisk: probabilidade de início de fogo, incluindo fatores humanos ou naturais.
- FireExposure: ameaça que um fogo já observado representa para determinado ativo.
- Vulnerability: suscetibilidade operacional do ativo florestal.
- DecisionPriority: política que combina perigo, exposição, confiança, vulnerabilidade e criticidade.

Um foco orbital do INPE ou FIRMS representa uma detecção dentro de um pixel.

Ele não pode ser apresentado automaticamente como:

- incêndio confirmado;
- área queimada;
- dano florestal;
- ocorrência validada em campo.

A interface deve usar expressões como “detecção orbital” ou “foco orbital não confirmado”.

## 6. Experiência principal

O ForestTwin é MAP FIRST, e não dashboard first.

Ao abrir o sistema, o usuário entra diretamente em um mapa operacional. Esse mapa domina a maior parte da área visível.

No mapa convergem:

- fazendas;
- polígonos de talhões;
- detecções orbitais;
- classificação de FireDanger;
- sensores;
- meteorologia;
- alertas;
- infraestrutura operacional;
- acessos, aceiros e pontos de água futuramente.

Ao selecionar um talhão, um painel contextual é aberto sem retirar o usuário do mapa.

O painel mostra, conforme os dados disponíveis:

- nome e identificação do talhão;
- prioridade operacional;
- FireDanger;
- detecção orbital mais próxima;
- distância corretamente calculada;
- temperatura;
- umidade;
- qualidade e atualidade dos dados;
- reason codes;
- origem das informações;
- histórico;
- estado do monitoramento;
- recomendações condicionadas a validação humana.

No desktop, esse contexto aparece em um HUD lateral.

Em telas menores, o mapa continua sendo preservado e os painéis se transformam em bottom sheets.

Cards e gráficos secundários não devem competir visualmente com o mapa.

## 7. Jornada principal do MVP

A jornada inicial é:

1. Abrir o ForestTwin.
2. Visualizar mapa, talhões e detecções orbitais.
3. Reconhecer ativos que precisam de atenção.
4. Pesquisar ou selecionar um talhão.
5. Abrir seu contexto sem abandonar o mapa.
6. Consultar perigo, observações, qualidade e reason codes.
7. Ver a prioridade operacional.
8. Consultar o histórico demonstrativo.
9. Tomar ou registrar uma decisão humana futuramente.

## 8. Estado atual do protótipo

Já existe um primeiro MVP web funcional.

O protótipo possui:

- mapa de satélite interativo;
- polígonos de talhões;
- coloração por nível de FireDanger;
- detecções orbitais representadas como pontos;
- visualização alternativa em heatmap;
- camada demonstrativa de sensores;
- controle independente das camadas;
- pesquisa por nome de talhão;
- painel de prioridades;
- painel contextual do talhão;
- reason codes;
- indicação explícita de decisão humana;
- histórico demonstrativo;
- layout responsivo;
- interface desktop em formato HUD;
- interface mobile com bottom sheet.

Os dados do modo operacional demonstrativo são simulados e carregam:

data_origin=simulated

A existência dessa demonstração não significa que os modelos foram validados cientificamente ou em campo.

Desde 2026-10-16 existe também a fatia **Estudo MS**, aprovada em 2026-10-15 e formalizada na ADR 0002. Ela tem contrato separado do demo e apresenta 85 detecções orbitais INPE de 2025 e cinco municípios IBGE 2023 (Água Clara, Brasilândia, Inocência, Selvíria e Três Lagoas), todos `data_origin=external`, históricos e não confirmados. Não são talhões, dados de empresas ou validação de campo. O pacote Python `research/` implementa ingestão imutável oficial, auditorias, painel município-dia, baseline/regressão logística, avaliação e exportação reproduzível de JSON versionado. O navegador valida contratos e `build_id` compatível, com erro explícito sem fallback ao demo. A API operacional, autenticação, tenancy, banco, alertas persistidos e shadow mode continuam planejados.

Na avaliação real publicada, o modelo melhora AP/Brier temporal (0.189831624/0.069472457 versus 0.105509121/0.070665861), mas piora no teste espacial reservado (0.064886784/0.063081989 versus 0.078808649/0.062908409). G2 não atingido; não promover esse resultado a validação operacional. Fontes, hashes, contagens, partições, incerteza e comandos estão em `docs/research/INPE_MS_STUDY.md`.

## 9. Prontidão para APIs

A interface não acessa o banco diretamente.

No modo operacional demonstrativo/HTTP, ela consome uma abstração chamada FireOpsGateway. O Estudo MS carrega JSON estático por um loader próprio validado, sem banco.

Atualmente existe uma implementação com dados simulados e uma implementação preparada para HTTP.

A futura integração usará:

GET /v1/operational-map

Parâmetros iniciais:

- farm_id;
- period_hours.

A URL base será fornecida por VITE_FIREOPS_API_URL.

A resposta da API é validada por Zod antes de entrar na aplicação.

Atualização 2026-12-14 (ADR0008): o código dessa abstração (FireOpsGateway, adaptadores demo/HTTP e contrato `OperationalMap`) saiu do branch ativo e está preservado sem alterações no branch `legacy/fireops`. A rota `GET /v1/operational-map` continua planejada; ao implementá-la, o desenho anterior pode ser recuperado como ponto de partida.

O frontend não deve enviar tenant_id como uma informação confiável. O backend deve derivar o tenant a partir da identidade autenticada.

## 10. Validações temporais e geoespaciais

O projeto precisa preservar os seguintes campos quando aplicáveis:

- observed_at;
- available_at;
- ingested_at;
- valid_from;
- valid_to;
- as_of.

Nenhuma previsão ou backtest pode utilizar informação que ainda não estava disponível naquele momento.

Regra obrigatória:

available_at <= as_of

Para o contrato atual:

observed_at <= available_at <= as_of

Distâncias métricas nunca podem ser calculadas diretamente em graus de latitude e longitude.

Operações de distância e área devem usar:

- CRS projetado apropriado; ou
- geography do PostGIS.

Geometrias precisam possuir SRID, versão, validade e área calculada corretamente.

## 11. Estratégia de produto

A evolução escolhida é:

1. Prova de conceito e definição semântica.
2. MVP web responsivo e Map First.
3. Integração com APIs e dados reais.
4. Shadow mode com usuários reais.
5. Validação de thresholds e orçamento de falsos alertas.
6. PWA para operação de campo e uso offline por incrementos.
7. Produção com SLOs, runbooks e auditoria.

A direção é web-first.

Não deve ser criada uma aplicação desktop nativa neste momento. Uma aplicação web responsiva oferece:

- implantação centralizada;
- atualizações sem reinstalação;
- acesso por desktop e tablet;
- melhor integração com mapas e APIs;
- evolução posterior para PWA;
- menor custo operacional inicial.

Aplicações móveis ou nativas só devem surgir quando houver requisitos de campo comprovados que a PWA não consiga atender.

## 12. Stack tecnológica definida

### Frontend

- Node.js LTS;
- TypeScript strict;
- React 19;
- Vite;
- MapLibre GL;
- TanStack Query;
- TanStack Router quando houver múltiplas rotas reais;
- Material UI;
- Zod;
- pnpm;
- Vitest;
- Testing Library;
- MSW;
- Playwright.

### Backend

- Python 3.13;
- FastAPI;
- Pydantic;
- SQLAlchemy 2;
- Alembic;
- psycopg 3.

### Banco e geoespacial

- PostgreSQL 17;
- PostGIS 3.5.

### Dados e arquivos

- S3 compatível;
- COG para rasters;
- Parquet e GeoParquet;
- Polars e Arrow;
- GeoPandas;
- Shapely;
- PyProj;
- Rasterio;
- rioxarray;
- Pandera.

### Machine Learning

- scikit-learn para baselines;
- LightGBM como primeiro algoritmo de boosting;
- SHAP e reason codes para explicabilidade;
- MLflow para experimentos e registro de modelos.

A fatia de pesquisa implementada usa Python 3.13/uv, pandas/NumPy, GeoPandas/Shapely/PyProj, scikit-learn e pytest, travados em `research/uv.lock`. Sua regressão logística e baseline sazonal são pesquisa municipal; LightGBM, SHAP e MLflow de produto permanecem planejados.

### Processamento assíncrono

- outbox transacional no PostgreSQL;
- Amazon SQS;
- Dead Letter Queue;
- workers idempotentes no ECS Fargate;
- EventBridge Scheduler.

### Infraestrutura

- AWS sa-east-1;
- ECS Fargate;
- RDS Multi-AZ;
- S3;
- ECR;
- CloudFront;
- WAF;
- ALB;
- Cognito;
- Secrets Manager;
- KMS;
- OpenTofu;
- Docker Compose no ambiente local.

## 13. Arquitetura

A arquitetura escolhida é um monólito modular.

Ele é implantado em processos separados:

- web;
- API;
- workers;
- scheduler;
- banco;
- object storage.

API e workers compartilham o mesmo domínio e os mesmos casos de uso.

A separação em processos não autoriza duplicação de regras de negócio.

Cada módulo deve seguir aproximadamente:

domain -> application <- interfaces
                 ^
                 |
          infrastructure

Responsabilidades:

- domain: entidades, valores, eventos e invariantes, sem dependência de framework;
- application: casos de uso e portas;
- infrastructure: banco, armazenamento, mensageria e integrações;
- interfaces: FastAPI, CLI e consumidores de fila;
- bootstrap: composição e injeção de dependências.

Módulos de negócio planejados:

- organizations;
- farms;
- plots;
- observations;
- fire_detection;
- fire_danger;
- fire_exposure;
- twin;
- alerts;
- incidents;
- model_registry;
- audit.

Microsserviços, Kafka, Kubernetes, Redis ou servidores especializados não devem ser introduzidos sem métricas que demonstrem necessidade e uma ADR formal.

## 14. Estratégia de dados

Os dados são organizados em três camadas:

- BRONZE: dados brutos, imutáveis e versionados.
- SILVER: dados validados, limpos e harmonizados.
- GOLD: features, labels, datasets e produtos analíticos reproduzíveis.

Fontes públicas consideradas:

- INPE Programa Queimadas;
- MapBiomas Fogo;
- classe de Silvicultura do MapBiomas;
- Sentinel-2 Level-2A;
- INMET;
- ERA5-Land;
- NASA POWER;
- GFS;
- modelos digitais de elevação;
- camadas públicas de contexto.

Dados prioritários de parceiros:

- polígonos reais de talhões;
- inventário e manejo;
- incidentes confirmados;
- aceiros;
- vias;
- água;
- infraestrutura;
- ações operacionais;
- outcomes.

## 15. Estratégia inicial de modelos

Labels previstos:

- weak_label: detecção orbital futura dentro da unidade ou buffer;
- orbital_confirmation: cicatriz de área queimada intersectando a unidade;
- strong_label: incidente confirmado em campo.

Target inicial de produto, ainda planejado para unidades florestais ou buffers versionados:

label_fire_detection_72h = 1 quando uma detecção elegível ocorrer entre t+1h e t+72h dentro da unidade ou de um buffer versionado.

Target municipal do **Estudo MS**, aprovado em 2026-10-15 e implementado conforme ADR 0002: `label_fire_detection_72h = 1` quando houver ao menos uma detecção elegível INPE do satélite de referência no município no intervalo **(t,t+72h]**, com corte diário às 00:00 UTC. Essa definição é específica do estudo e não altera silenciosamente o target inicial de produto.

O estudo usa malha IBGE 2019 para features e associação de labels, calendário/geografia estática disponível antes de 2021, treino 2021–2022 e validação 2023 fora dos cinco municípios reservados. 2024 é auditado e excluído do painel/ajuste; 2025 separa teste temporal dos outros 74 municípios e teste espacial dos cinco reservados. Os últimos três dias de cada ano são excluídos por cobertura. Detecções anuais são labels retrospectivos, nunca features com disponibilidade histórica presumida. No mapa, `available_at=ingested_at` é a primeira obtenção completa do arquivo, com `observed_at <= available_at <= as_of`; não há replay operacional histórico.

Ambos os targets estimam futura detecção orbital. Eles não equivalem à previsão de um incêndio real confirmado. Baseline e regressão logística do estudo são Predictions; limiares e top-5 estaduais são políticas experimentais de pesquisa, sem DecisionPriority operacional, alerta ou despacho. Métricas espaciais inferiores ao baseline, métricas nulas, incerteza e divergências de associação devem permanecer visíveis.

FireExposure começa como um score geoespacial determinístico e permanece separado do target preditivo. *Revisado pela ADR0013 (2026-12-15):* a área Decisão também mostra exposição em R$ = chance anual de detecção orbital por célula × valor estimado × fração perdida (hipótese), separada do alvo e marcada como estimativa/hipótese.

Toda previsão precisa registrar:

- as_of;
- horizonte;
- versão do dataset;
- feature set;
- modelo;
- threshold;
- qualidade;
- incerteza;
- reason codes.

O modelo deve poder se abster quando os dados forem insuficientes, estiverem fora da distribuição ou apresentarem baixa qualidade.

## 16. Segurança

Princípios:

- defesa em profundidade;
- menor privilégio;
- deny-by-default;
- evidência auditável.

Regras obrigatórias:

- TLS 1.2 ou superior;
- criptografia KMS em repouso;
- banco e workers em sub-redes privadas;
- autenticação OIDC/OAuth2;
- Cognito como provedor padrão;
- MFA para administradores e operadores privilegiados;
- RBAC;
- tenant_id obrigatório;
- Row-Level Security;
- testes negativos de acesso entre tenants;
- nenhum segredo no Git, frontend, logs ou notebooks;
- GitHub Actions usando OIDC para AWS;
- auditoria append-only;
- artefatos de modelo com origem, manifesto, versão e hash;
- proibição de carregar pickle externo não confiável;
- alerta crítico condicionado a política aprovada e gate humano.

A interface jamais pode acessar o banco diretamente.

## 17. Ciclo dos alertas

Estados previstos:

OPEN
-> ACKNOWLEDGED
-> IN_PROGRESS
-> RESOLVED
-> CLOSED

Estados alternativos:

- SUPPRESSED;
- EXPIRED.

Toda transição registra:

- ator;
- tenant;
- timestamp;
- motivo;
- correlação;
- ação;
- alvo.

## 18. Política operacional inicial

- Baixo: monitoramento normal.
- Moderado: revisar evolução e disponibilidade.
- Alto: verificar brigada, equipamentos, acessos e necessidade de inspeção.
- Crítico: confirmação humana imediata e aplicação do protocolo do cliente.
- Dados insuficientes: abstenção, fallback ou verificação.

Esses thresholds são provisórios.

Os thresholds finais pertencem à política de cada cliente e precisam ser validados em shadow mode.

## 19. Claims permitidos

Antes da existência de ground truth de parceiros, o produto pode afirmar:

“O modelo estima a probabilidade de futura detecção orbital associada a uma unidade de silvicultura e contextualiza sua exposição a fogo observado.”

Esse é um claim de produto condicionado à implementação/avaliação correspondente, não um resultado já demonstrado pelo protótipo. Para a pesquisa implementada, o claim é: “O estudo retrospectivo estima futura detecção orbital por município de MS; melhora o baseline temporal, mas não o espacial, e não atingiu G2.” Não extrapolar suas métricas a unidades de silvicultura ou validação operacional.

O produto não pode afirmar:

- que prevê incêndios reais com certeza;
- que garante ausência de fogo;
- que reduz perdas em um percentual específico (a ADR0013 permite mostrar "redução esperada sob estas hipóteses" em R$, sempre com o selo estimativa/hipótese, nunca como resultado comprovado);
- que tomou decisões autônomas de despacho;
- que dados simulados representam evidência de campo.

## 20. Itens fora do primeiro MVP

Não fazem parte do MVP inicial:

- experiência 3D fotorrealista;
- propagação física de fogo em alta fidelidade;
- despacho autônomo de brigadas;
- IoT em grande escala;
- YieldML no mesmo lançamento;
- Expected Loss tratado como contabilidade exata (a ADR0013 introduz exposição em R$ apenas como estimativa aproximada, não contabilidade);
- microsserviços prematuros;
- Kafka;
- Kubernetes;
- banco e ingestões reais já completos;
- autenticação enterprise completa;
- thresholds validados por parceiro.

## 21. Harness Engineering

O projeto utiliza gates verificáveis.

Gates macro:

- G0 Harness: fontes de verdade, CI e ambiente reproduzível.
- G1 Dados: contratos, proveniência, idempotência e leakage auditado.
- G2 Modelo: baseline superado em testes temporais e espaciais, com calibração.
- G3 Segurança: threat model, isolamento, restore test e auditoria.
- G4 Shadow pilot: usuário real, orçamento de falsos alertas e revisão de incidentes.
- G5 Produção: SLOs, runbooks, on-call e aprovação humana.

Validação atual do frontend:

pnpm test
pnpm lint
pnpm typecheck
pnpm build

O CI executa a mesma sequência com lockfile pnpm congelado. Para a pesquisa implementada, também instala Python 3.13 com `uv sync --project research --locked --python 3.13` e executa `uv run --project research --locked pytest research/tests -q` usando `research/uv.lock`. A reprodução oficial completa usa `uv run --project research python -m foresttwin_study build --repo-root .`; fontes oficiais não são baixadas nos testes CI. Playwright complementa a verificação local da UI e do JSON real.

Mudanças de semântica, stack, segurança, tenancy, targets ou claims exigem:

1. ADR;
2. análise de impacto;
3. alternativas consideradas;
4. critérios de migração;
5. plano de rollback;
6. atualização da memória canônica;
7. testes verificáveis.

## 22. Invariantes que outra IA deve respeitar

Ao trabalhar neste projeto:

1. Nunca confundir detecção orbital com incêndio confirmado.
2. Nunca utilizar dados que não estavam disponíveis no as_of.
3. Nunca calcular distância métrica diretamente em graus.
4. Nunca permitir que a UI acesse o banco.
5. Nunca misturar dados de tenants.
6. Nunca carregar modelo sem origem confiável, versão e hash.
7. Nunca emitir alerta crítico experimental sem gate humano.
8. Toda ingestão deve ser idempotente.
9. O dado bruto deve ser preservado.
10. Toda previsão deve registrar versões, qualidade e reason codes.
11. Dados simulados devem carregar data_origin=simulated.
12. Eventos são imutáveis; correções criam novas versões ou eventos.
13. O histórico não pode ser sobrescrito silenciosamente.
14. Não inventar resultados científicos, validações de campo ou integrações inexistentes.
15. Alterações estruturais precisam de ADR.
16. O Estudo MS usa município-dia e target (t,t+72h]; não atribuir suas observações ou métricas a talhões/empresas nem confundi-lo com o target inicial de produto.
17. Preservar hashes, primeira obtenção, auditorias e versões brutas/completas do estudo; dados anuais sem disponibilidade histórica por linha não entram como features presumidamente disponíveis.
18. Manter resultados espaciais inferiores ao baseline, G2 não atingido e métricas indefinidas como null; nenhum limiar/ranking experimental autoriza alerta ou ação operacional. Pela ADR0013, a ordem de ações sob orçamento pode ser mostrada como apoio à decisão, nunca como ordem operacional sem confirmação humana e protocolo da empresa.

## 23. Dependências ainda abertas

Para transformar o MVP em produto validado, ainda são necessários:

- empresa piloto;
- polígonos reais;
- ground truth de incidentes;
- especialista em proteção florestal e incêndios;
- validação de thresholds;
- protocolo operacional do cliente;
- shadow mode;
- orçamento aceitável de falsos alertas;
- diferenciação comercial comprovada.

A rota de parceria preferida é por meio do IPEF/PROTEF e empresas filiadas.

## 24. Orientação para continuidade

Antes de alterar o projeto, leia nesta ordem:

1. AGENTS.md
2. PROJECT_MEMORY.md
3. ARCHITECTURE.md
4. SECURITY.md
5. docs/domain/DOMAIN_MODEL.md
6. documento específico da tarefa em docs/

Em caso de conflito, a autoridade é:

PROJECT_MEMORY.md
> ADR aceita mais recente
> SECURITY.md e ARCHITECTURE.md
> especificações de domínio, dados ou ML
> planos de execução
> conversas e prompts externos

A ADR 0002 formaliza a fatia de pesquisa aprovada e esta memória distingue seus targets e limites do produto. `docs/research/INPE_MS_STUDY.md` documenta o bundle publicado; fatos numéricos devem ser conferidos nos JSONs, no manifesto e nos hashes brutos reais antes de novos claims. Planos e relatórios de execução não provam por si só implementação ou validação de campo.

O objetivo da próxima IA deve ser evoluir o ForestTwin por pequenas fatias verticais completas, sempre com critérios de aceitação, testes, segurança e documentação.

## 25. Extensão regional autorizada em 2026-11-29

ADR 0003 acrescenta Monitor regional INPE, consulta recente INMET, camada pública MapBiomas e experimento meteorológico exploratório. O bundle original Estudo MS é preservado. Consulte código/artefatos e relatórios atuais antes de citar números novos.

`foresttwin_study.live` coleta lotes oficiais de dez minutos para os cinco municípios, preserva bytes e tentativas em SQLite local, publica `public/runtime/inpe.json` atomicamente (fora do Git desde ADR0008 §3) e recupera lacunas nas últimas 24h. A UI mostra idade/cobertura/erros e oferece diário de revisão local exportável com identidade autodeclarada. A execução contínua depende do processo worker e computador ligados. Isso não fornece autenticação, entrega externa de alertas, operação multi-tenant ou validação de campo.

`weather_recent` consulta estações INMET reais e publica `public/runtime/weather.json`. Respostas vazias são indisponibilidade, nunca chuva zero. Na implementação, a API recente retornou HTTP204 para as três estações consultadas. Não apresentar essa consulta como leitura meteorológica disponível.

`silviculture` obtém tiles oficiais da plataforma MapBiomas classe9/2025. A máscara local é uma amostragem visual de aproximadamente72m; distâncias projetadas se referem a essa máscara e centros de pixels. Limites originais de talhão, espécie, proprietário e dano continuam desconhecidos.

`weather` compara três modelos nos mesmos município-dias: referência mensal, calendário/geografia, e calendário/geografia com chuva7d, umidade mínima24h e vento máximo24h anteriores ao corte. Treino2021–22, seleção2023, avaliação2025 já conhecida, portanto exploratória. Arquivos anuais INMET não provam disponibilidade histórica por registro. Há imputação ajustada só no treino e cobertura explícita. Na primeira execução regional, AP melhorou (~0.0649→0.0769) e Brier piorou (~0.0631→0.0659); melhora conjunta não demonstrada. Brasilândia e Selvíria têm zero dias com cobertura meteorológica completa em2025 nas estações fixadas. Protocolo prospectivo2027 está documentado e exige congelamento auditável e inputs realmente disponíveis no corte. Nenhum resultado autoriza alerta crítico ou despacho.

## 26. Polimento de uso regional

Atualização 2026-12-01 conforme ADR0004: meteorologia atual tem fonte alternativa Open-Meteo/NOAA GFS (`gfs_global`), explicitamente `model_estimate`, para pontos de referência de cinco sedes municipais. Dados externos de modelo não equivalem a medições de estação nem a validação de previsão de fogo. `model_locations` preserva validade, primeira obtenção, consulta, URL/hash e unidades. Brutos/attempts ficam em research/data/open-meteo-recent. Falha usa último valor verificável com estado stale sem rejuvenescer timestamp. INMET continua com estado independente. Não usar essa fonte para substituir as features do estudo histórico INMET sem novo experimento. Silvicultura é verde; detecções orbitais são pontos laranja. Estado das fontes aparece acima do mapa e INPE atualizado se refere apenas aos lotes INPE.

O monitor passa a ser a entrada padrão sem API operacional configurada. `?view=live`, `?view=study` e `?view=operations` abrem cada área diretamente e acompanham voltar/avançar do navegador. O cenário demonstrativo mantém seu estado depois de visitado. Cabeçalho e layout responsivo usam a identidade existente e dão prioridade ao mapa.

O monitor oferece filtros de município, horas anteriores ao `as_of` do snapshot e revisão local. Mapa, lista e CSV usam a mesma seleção, ordenada por passagem recente. CSV contém coordenadas, horários UTC, satélite, fonte, hash e situação da revisão, com proteção para fórmulas de planilha. Selecionar município ou detecção centraliza o mapa; um botão restaura toda a região. Meteorologia e cobertura/fontes têm abas próprias. Datas de interface indicam Brasília e horários UTC permanecem na evidência. Fonte antiga, vazia ou inválida continua explicitamente identificada.

## 27. Previsão contínua experimental

Conforme ADR0005, `forecast_training` implementa novo ajuste regional município-hora com calendário, município, temperatura/umidade/vento GFS histórico e contagem recente da referência AQUA_M-T em (t-27h,t-3h]. O alvo é detecção futura da referência em (t,t+72h]. Malha original2019. Treino2021-04 a2022, validação2023 e teste2025 com purgas temporais. O novo ajuste usa os cinco municípios, sem validação espacial; não reinterpreta o estudo anterior que os reservou. Arquivos GFS históricos e anuais INPE não demonstram disponibilidade individual em tempo histórico. A hipótese de atraso3h e sensibilidades0/3/6h permanecem explícitas.

Bundle novo em public/forecast/{model,evaluation,protocol,manifest}.json, com pinning de modelo/manifesto/entradas. O ajuste real usou162555linhas; teste43305horas municipais. AP/Brier do completo~0.189974/0.058774 versus mensal~0.155884/0.062980 e calendário~0.192437/0.058506. Incremento meteorologia/focos recentes não melhorou calendário. Intervalos pareados da diferença com mensal incluem0. No limiar experimental, precisão13.81%,recall61.88%,86.19% das janelas selecionadas falsamente positivas. Isso não autoriza alegação de confiabilidade operacional nem contagem de alertas/incidentes independentes.

`forecast_live --watch` atualiza INPE/GFS a cada10min e emite uma previsão por município/hora, com as_of real após leitura das fontes. Preserva modelo, entradas e previsões imutáveis no SQLite research/data/live/forecast.sqlite3. Repete a mesma hora sem sobrescrever previsão. Recusa entradas antigas, futuras, inválidas, fora do suporte ou com cobertura insuficiente. As contagens usam a referência e a malha2019, relendo os brutos nacionais, não as associações2023 do mapa.

Avaliação prospectiva após72h+6h exige cobertura completa. Lacunas são não avaliáveis; AP de uma classe fica null. Publicações tardias podem criar novas versões dos desfechos, inclusive depois da margem. As primeiras5previsões reais foram emitidas2026-12-02T01:06:43Z; confiabilidade prospectiva inicialmente pendente. Não tratar essas probabilidades experimentais como alerta ou decisão.

Anomalia observada: loteINPE00:20 contém108registros semhora, de outros satélites. Monitor geral mantém erro. No cálculo específico do alvo, registros inequivocamente de outros satélites/regiões ou intervalos de data disjuntos podem ser excluídos com prova preservada. Datas parciais são intervalos, nunca meia-noite inventada; sobreposição potencial bloqueia emissão/apuração. Essa recuperação é específica à janela e não declara o lote genericamente válido.

### 27.1 v2 com variáveis de seca, em sombra (ADR 0007, 2026-12-14)

`gfs-reference-72h-v2` acrescenta chuva acumulada, dias sem chuva, Índice de Monte Alegre, VPD e extremos de 24 h (`drought.py`, só horas encerradas antes de `t`, ausência = abstenção). No teste 2025, já examinado, **nenhum conjunto supera calendário + município** pelo critério pré-registrado (IC 95% de AP e Brier). A v1 continua primária e congelada; a v2 só registra emissões em sombra, em coorte e JSON próprios. Não apresentar a v2 como melhoria nem como previsão exibida.

## 28. Apresentação do Estudo MS para TCC

Curadoria de interface em 2026-12-01 mantém os artefatos científicos e seus resultados. Observações reúne mapa, filtros de município/data UTC, distribuição mensal dos pontos e CSV do mesmo recorte. Origem, hashes e detalhes completos ficam em seções expansíveis. Selecionar município filtra os registros; restaurar recorte completo volta aos 85 pontos de 2025.

Método e resultados usa relatório amplo com problema, fontes, unidade de análise, particionamento, três experimentos selecionáveis, interpretação de AP/Brier, conclusões, limitações e reprodução. Extensões INMET e GFS têm validação própria; falha de uma extensão não vira zero nem bloqueia o original. Auditoria científica original, nulos e resultados desfavoráveis continuam acessíveis ao final. Diário e horário não são a mesma população; MapBiomas é contexto visual e não feature desses modelos.

Apresentação amplia a leitura e permite sair com Esc. Impressão inclui os três experimentos; síntese TXT reúne números dos artefatos validados e fontes; downloads JSON preservam rastreabilidade. Esses recursos são material de apoio ao TCC, sem alterar o status exploratório, atingir G2 ou demonstrar confiabilidade operacional.

## 29. Interface focada e contexto meteorológico por detecção

Pedido posterior do usuário em2026-12-01 substitui a interface da seção28: retirar a aba FireOps e os controles de apresentação/método/resultados, pois fará slides externos. ADR0006 formaliza duas áreas ativas: Monitor regional e Histórico de detecções. Links operations caem no monitor; VITE_FIREOPS_API_URL não seleciona interface antiga. Artefatos científicos/brutos permanecem. Por instrução do usuário em2026-12-14 (ADR0008), o código legado de contratos FireOps saiu do branch ativo e ficou preservado no branch `legacy/fireops`; não reativar essa aba sem instrução do usuário.

Selecionar uma detecção mostra contexto GFS nas coordenadas solicitadas e na hora UTC truncada para baixo da passagem. Não usa a meteorologia atual para explicar2025 nem substitui o ponto pela sede municipal. Temperatura, umidade, vento/direção, precipitação e série de25registros horários até a hora da passagem são estimativas de grade. Chuva24h exige as24leituras horárias anteriores completas; faltas são null. Fonte, primeira obtenção, coordenadas retornadas e SHA-256 ficam acessíveis, com CSV. Não inferir causa, incêndio confirmado, perigo validado ou melhoria preditiva a partir desse contexto.

`point_weather` preserva respostas originais e metadados em research/data/detection-weather, publica public/weather/detections.json atomicamente e aceita --watch (120s) para novosIDs do monitor. Publicação inclui os85históricos e o recorte live atual; evidências antigas permanecem no disco. available fica em cache imutável; partial/unavailable são tentados novamente após cooldown6h, com versões preservadas. Fonte recente api.open-meteo.com/v1/forecast; histórica historical-forecast-api.open-meteo.com/v1/forecast; modelo gfs_global, unidades explícitas. Dados de outroID/coordenada/passagem são recusados. O frontend relê o snapshot, não dispara ingestão. Sem coletor ligado, novos pontos podem ficar pendentes; falha meteorológica não bloqueia as detecções.

A coleta inicial retornou85/85contextos históricos completos, com2125registros horários e10625valores meteorológicos externos. Isso é completude dessa coleta, não acurácia meteorológica ou confiabilidade de previsão de fogo. Modelos/avaliações originais permanecem inalterados, inclusive G2nãoatingido e validação operacional pendente.

## 30. Sistema de design e layout com mapa em destaque (ADR0009, 2026-12-14)

Por pedido do usuário (Bloco 4), `src/app/tokens.css` concentra todas as cores literais (29) e os tokens de espaçamento, raio, sombra, tipografia (Inter, mínimo 12 px, algarismos tabulares) e movimento; `theme.ts` espelha os tokens no MUI por variáveis CSS. Há modo escuro por `prefers-color-scheme` com seletor no cabeçalho (claro/escuro/sistema, salvo em `localStorage`), e o MapLibre usa os mesmos tokens. O cabeçalho fixo mostra Histórico, Monitor, Previsão e Laboratório e o estado das fontes publicadas por cor, forma e texto. O mapa ocupa a área principal com painel recolhível (folha inferior abaixo de 768 px); avisos de limitação viram faixa com "Saiba mais", sem mudar o texto. Dependências novas: `@mui/icons-material` (único conjunto de ícones) e `@fontsource-variable/inter`. Capturas de referência das quatro áreas (1440×900 e 390×844, claro e escuro) ficam em `e2e/visual.spec.ts-snapshots`, renderizadas no Windows; a CI não roda a tag `@visual`. Ao mudar visual de propósito, atualizar com `pnpm test:visual --update-snapshots`. Não usar cor solta fora de `tokens.css` nem cor como único portador de estado ou risco.

## 31. Três áreas: Mapa, Previsão e Decisão (ADR0010, 2026-12-15)

Por pedido do usuário (fase 2, Bloco A), a navegação passa de quatro para três áreas, cada uma respondendo a uma pergunta. **Mapa** junta Histórico e Monitor com seletor de período (24 h, 7 dias, 30 dias, 2025) e camadas ligáveis (detecções, clima, plantios); o clima é estimativa GFS nas sedes e fica desligado em 2025, pois a meteorologia atual não descreve o passado. **Previsão** tem mapa próprio com cinco níveis fixos de chance de detecção orbital (texto na legenda; abstenção sem cor) e a faixa "O modelo ainda não supera a referência de calendário". **Decisão** substitui o Laboratório: estado vazio para risco por célula até existir estudo por célula, e a "Demonstração com dados simulados" com selo fixo durante a rolagem. URLs antigas (`study`, `live`, `operations`, `twin`) redirecionam. Capturas de referência existem por plataforma (`-win32`, `-linux`); a CI compara as Linux. Esta seção atualiza a lista de áreas das seções 29 e 30.

## 32. Risco por célula de plantio (ADR0011, 2026-12-15)

Por pedido do usuário (fase 2, Bloco B), `research/foresttwin_study/cells/` prevê por célula de 1 km (UTM 22S) dentro dos plantios MapBiomas classe 9, em vez de por município: 12.028 células, alvo = detecção orbital do satélite de referência INPE na célula em 72 h após a meia-noite local (não incêndio confirmado). Treino 2021–2022, validação 2023, teste 2025 (já examinado; exploratório). Uma só `cell_features` serve treino e emissão, com cortes próprios: focos INPE 3 h, chuva ERA5 (Open-Meteo; ERA5-Land não tem precipitação lá) 7 dias, Sentinel-2 L2A 24 h e até 60 dias; OSM atual é limitação. Ausência = abstenção. MapBiomas Fogo mensal é rótulo secundário só de avaliação; FIRMS VIIRS é fonte separada que exige `FIRMS_MAP_KEY` do ambiente (nunca registrar a chave) e não entra no modelo. **No teste 2025 nenhum conjunto (focos vizinhos, chuva, vegetação, paisagem, completo) supera calendário + município** com IC 95% de AP e Brier excluindo zero; nos orçamentos de 10 e 50 células/dia nenhuma selecionada teve detecção. A área Decisão mostra o mapa de células, a lista das maiores chances como ordenação experimental e a tabela com intervalos; a emissão do dia fica em `public/runtime/cell-risk.json`. Não apresentar o ranking por célula como prioridade operacional validada.

## 33. Ocorrências de campo, ficha do modelo, reprodução, coleta agendada e relatório (ADR0012, 2026-12-15)

Por pedido do usuário (fase 2, Bloco C). **Ocorrências de campo** ficam no `localStorage`, com CSV de exportação/importação (data, local, causa, área, fonte), selo "Relato de campo" e a detecção orbital mais próxima (2 km, ±24 h) quando há dado; servem **só para validação e não entram no treino** sem ADR nova. A **ficha do modelo** na Previsão traz finalidade, dados, períodos, limites, onde falha e calibração por split com IC de Wilson; cada probabilidade mostra a taxa observada em 2025 na mesma faixa. A **reprodução de 2025** (`public/cells/replay-2025.json`) mostra a emissão da véspera ao lado das detecções seguintes, sem mudar métricas. A **coleta é só local** (escolha do usuário; sem GitHub Action): `foresttwin_study.schedule` (`pnpm collect:schedule`) em horários fixos grava `public/runtime/collection-status.json`, e o cabeçalho mostra "há X min" e "coleta falhou"; `scripts/register-collection-tasks.ps1` é opcional e só o usuário roda. O **relatório** `?view=report` sai em PDF pelo navegador, com a limitação escrita no documento; valor exposto e ações aguardam o Bloco D.

## 34. Valor exposto e ações sob orçamento (ADR0013, 2026-12-15)

Por pedido do usuário (fase 2, Bloco D), com a decisão de seguir o pedido como escrito e revisar §15, §19, §20 e o invariante 18. `research/foresttwin_study/decision/` calcula, por célula de 1 km: valor = hectares (fração MapBiomas 2025 × 100 ha) × volume em pé (120 m³/ha, **hipótese sem fonte**) × preço (R$ 107,69/m³, **IBGE PEVS 2024 tabela 291**, eucalipto para celulose, MS); chance anual de detecção orbital = 1 − ∏(1 − p_d)^(1/3) das emissões de 72 h do teste 2025 (modelo e calendário); exposição = chance × valor × fração perdida (100%, limite superior). Ações: aceiro 17% (Oliveira et al. 2016, IJWF, doi:10.1071/WF15146, simulação no Algarve), ronda 10% (hipótese; Prestemon et al. 2010 só dá a direção), torre 10% em 15 km (hipótese sem referência); custos são exemplos sem fonte. PuLP/CBC escolhe as ações que mais reduzem a exposição com custo ≤ orçamento (R$ 1,5 mi × 0,6/0,8/1,0/1,2), uma por célula; o navegador recalcula com regra gulosa quando o usuário edita premissas. Resultado publicado: só torres são escolhidas (efeito das hipóteses de raio e custo); a soma das chances anuais espera 76 (modelo) ou 129 (calendário) células com detecção contra 39 observadas em 2025, então a exposição está inflada. Todo número de valor e efetividade carrega o selo "estimativa/hipótese"; nada disso é recomendação operacional nem prova de redução de perdas.

## 35. Anos 2021 a 2026 no Mapa (ADR0014, 2026-12-15)

Por pedido do usuário, o Mapa ganhou uma lista **Ano** (2026 até hoje, 2025 a 2021) ao lado de 24 h, 7 dias e 30 dias. 2021–2024 vêm dos arquivos anuais de referência do INPE, recortados nos cinco municípios com a malha IBGE 2023 (`public/study/years/ms-<ano>.json`, versionados com hash); 2026 vem dos arquivos mensais e diários com todos os satélites, filtrados a AQUA_M-T em MS (`public/runtime/inpe-2026.json`, fora do Git, `partial_provisional`, job diário `year` às 06:40 ou `pnpm collect:year`). O mesmo método reproduz as 85 detecções de 2025, e os mensais de ago/set 2025 batem com o anual. Cada ano mostra seu papel (treino, validação, excluído, teste, fora do protocolo); nenhum desses arquivos é entrada de modelo e o protocolo não muda. Contexto meteorológico e de silvicultura por detecção segue só em 2025. Contagens em 2026-12-15: 154, 97, 112, 369, 85 e 39 (até 15/12).

## 36. Camada VIIRS (NASA FIRMS) no Mapa (ADR0015, 2026-12-15)

O usuário criou a MAP_KEY do FIRMS e ela fica na variável de ambiente `FIRMS_MAP_KEY` (nunca em arquivo, commit ou artefato). O Mapa ganhou a camada **VIIRS (NASA)** nos períodos recentes: focos dos satélites Suomi NPP e NOAA-20 dos últimos 5 dias (máximo da API de área), recortados nos cinco municípios, em `public/runtime/firms-viirs.json` (`pnpm collect:viirs` ou job `viirs` a cada 30 min). Cada satélite é fonte própria; cada ponto é detecção orbital não confirmada, desenhada como anel vazado para não se confundir com o INPE, nunca somada à série do INPE e não é entrada de modelo. Sem chave ou com falha, a fonte fica indisponível e nada é inventado. O limite de dias do módulo FIRMS foi corrigido de 10 para 5.

## 37. Plantios legíveis, áreas urbanas e células fora das cidades (ADR0016, 2026-12-16)

O pedido "plantios cobrem a cidade" foi medido antes de corrigir: a máscara MapBiomas (zoom 11, ~72 m) concorda em 98,9% com os tiles de zoom 13 (~18 m, pixels nativos) ao redor de Três Lagoas, não há plantio a 2 km do centro, e só 0,07 km² dos 89,4 km² urbanos (IBGE 2019 + OSM residencial) caem nela. A causa era de estilo: sem base cartográfica o verde a 55% parecia cobrir tudo, e no modo escuro a camada não era criada (`color(srgb …)` recusado pelo MapLibre). Com a concordância do usuário a máscara não foi regenerada. Plantios agora são translúcidos com contorno, só a partir do zoom 9; áreas urbanas (`public/study/urban.geojson`, hash em `urban.json`, `pnpm research:urban`) aparecem em cinza com o nome das sedes, como contexto e não como entrada de modelo. Células de 1 km com mais de 5% urbanizado saem da grade (19 de 12.028; versão anterior em `research/data/builds/cells-1000m-d7255f66771524ed`). A conclusão do estudo por célula não muda (nenhum conjunto supera o calendário), mas o conjunto exportado passou de focos vizinhos para paisagem, por instabilidade da escolha na validação; com isso a exposição anual pelo modelo foi de R$ 63,8 mi para R$ 108,6 mi e a emissão diária deixa de depender do snapshot do INPE.

## 38. Clima e silvicultura por detecção em 2021–2024 e 2026 (ADR0017, 2026-12-16)

O painel de uma detecção fora de 2025 deixou de dizer "só existe para 2025". `foresttwin_study.year_context` grava, para cada detecção, as 25 horas até a hora UTC da passagem (ERA5 do arquivo Open-Meteo nos períodos fechados; GFS da API Open-Meteo nos últimos 7 dias, que o ERA5 ainda não cobre) e a distância à máscara MapBiomas classe 9 do ano anterior (2026 usa a máscara completa de 2025 já publicada). 2021–2024 ficam versionados em `public/study/years/weather-<ano>.json` com hash em `weather-manifest.json`; 2026 fica em `public/runtime/` (job diário `year_context` às 07:10 ou `pnpm collect:year-context`). O navegador confere o hash e o recorte de detecções. A tela rotula "Estimativa de modelo · ERA5/GFS" e avisa que não é comparável entre anos (2025 segue com GFS arquivado e máscara 2025). Ausência é null/indisponível com motivo. Não entra em modelo. Coleta de 2026-12-16: 771 detecções, todas com ERA5 completo e distância calculada.

## 39. Previsão nunca vazia (ADR0018, 2026-12-16)

A Previsão mostrava "0 de 5 municípios com estimativa vigente" e "Emissor desatualizado" porque só exibia horizontes de 72 h ainda abertos e as emissões disponíveis eram de 02/12 (coleta local parada: INPE 13 dias, meteorologia e previsão 14 dias em 16/12). Sem emissão vigente, cada município mostra agora a referência de calendário do modelo ao vivo (`model.json` `baseline.month_probabilities`, mês UTC, hash conferido no manifesto; igual para os cinco municípios), com o selo "Referência de calendário · sem clima", e a última emissão em cinza ("emitida há X dias, vencida"). Sem o modelo publicado o número é null, nunca zero. O cartão "Coleta parada" diz qual fonte parou, há quanto tempo, o último erro e o comando `pnpm collect:now` (roda todos os coletores uma vez e atualiza `collection-status.json`). "Confiabilidade acompanhada" só aparece com previsão avaliada; a ficha do modelo e a calibração começam recolhidas; em telas largas a lista rola no painel para o mapa ficar na primeira tela. Modelo, worker e snapshots não mudam.
