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

Todos os dados atuais são simulados e carregam:

data_origin=simulated

A existência dessa demonstração não significa que os modelos foram validados cientificamente ou em campo.

## 9. Prontidão para APIs

A interface não acessa o banco diretamente.

Ela consome somente uma abstração chamada FireOpsGateway.

Atualmente existe uma implementação com dados simulados e uma implementação preparada para HTTP.

A futura integração usará:

GET /v1/operational-map

Parâmetros iniciais:

- farm_id;
- period_hours.

A URL base será fornecida por VITE_FIREOPS_API_URL.

A resposta da API é validada por Zod antes de entrar na aplicação.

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

Target científico inicial:

label_fire_detection_72h = 1 quando uma detecção elegível ocorrer entre t+1h e t+72h dentro da unidade ou de um buffer versionado.

Esse target estima futura detecção orbital. Ele não equivale diretamente à previsão de um incêndio real confirmado.

FireExposure começa como um score geoespacial determinístico e permanece separado do target preditivo.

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

O produto não pode afirmar:

- que prevê incêndios reais com certeza;
- que garante ausência de fogo;
- que reduz perdas em um percentual específico;
- que tomou decisões autônomas de despacho;
- que dados simulados representam evidência de campo.

## 20. Itens fora do primeiro MVP

Não fazem parte do MVP inicial:

- experiência 3D fotorrealista;
- propagação física de fogo em alta fidelidade;
- despacho autônomo de brigadas;
- IoT em grande escala;
- YieldML no mesmo lançamento;
- Expected Loss tratado como contabilidade exata;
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

O CI deve executar a mesma sequência com lockfile congelado.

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

O objetivo da próxima IA deve ser evoluir o ForestTwin por pequenas fatias verticais completas, sempre com critérios de aceitação, testes, segurança e documentação.