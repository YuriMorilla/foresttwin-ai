# ForestTwin FireOps: MVP web Map First

Data: 2026-09-26
Estado: desenho aprovado em conversa; aguardando revisão deste documento

## Intenção e limite da entrega

Criar nesta pasta vazia o primeiro subprojeto executável da ForestTwin AI: um MVP web responsivo para o coordenador de proteção florestal identificar talhões que merecem atenção, entender as evidências disponíveis e consultar a prioridade operacional demonstrativa sem sair do mapa. O contexto mestre está em `PROJECT_MEMORY.md`. A descrição de um protótipo anterior nesse arquivo é contexto fornecido pelo usuário; seu código não existe neste repositório.

O sucesso desta entrega é abrir o aplicativo localmente, navegar por um mapa de satélite, inspecionar talhões e detecções simuladas, pesquisar um talhão, controlar camadas e ler um painel que explicita origem, tempo, qualidade, justificativas e necessidade de validação humana. O aplicativo deve funcionar em desktop e em telas pequenas. Nenhuma tela deve sugerir que dados simulados sejam evidência de campo ou que uma detecção orbital confirme incêndio.

Esta é a primeira fatia da estratégia do contexto mestre. Integrações reais, backend, autenticação, multitenancy operacional, ingestão, modelos científicos, alertas persistidos, shadow mode, PWA e produção são entregas posteriores. Não há claim de validação científica ou de redução de perdas.

## Abordagem escolhida

O MVP é uma aplicação React 19 com TypeScript strict e Vite. Usa MapLibre GL para o mapa, Material UI para controles e painéis, TanStack Query para estado remoto e Zod para validar o contrato antes de qualquer dado entrar na interface. `pnpm` gerencia dependências e lockfile.

A UI acessa somente `FireOpsGateway.getOperationalMap({ farmId, periodHours })`. Um adaptador local retorna um cenário simulado e imutável; outro adaptador consulta `GET /v1/operational-map?farm_id=...&period_hours=...` em `VITE_FIREOPS_API_URL`. O frontend nunca envia `tenant_id`. Sem URL de API, o aplicativo entra explicitamente em modo demonstração. Com URL configurada, falhas de rede ou de validação mostram erro e opção de tentar novamente; não há troca silenciosa para dados simulados.

O mapa usa imagem de satélite raster e atribuição visível. Uma camada cartográfica alternativa pode aparecer quando os tiles falharem, com aviso de que o satélite está indisponível. A data e a origem da imagem base são apresentadas separadamente dos dados operacionais. A [documentação oficial do MapLibre](https://maplibre.org/maplibre-gl-js/docs/examples/display-a-satellite-map/) demonstra essa composição; a fonte de tiles e as condições de uso devem ser conferidas antes de publicar fora do ambiente de demonstração.

## Contrato e semântica

O contrato versionado `OperationalMapResponse` contém `as_of`, fazenda, talhões, observações, avaliações de `FireDanger`, prioridades demonstrativas e histórico. Cada item aplicável preserva `observed_at`, `available_at`, `ingested_at`, `valid_from`, `valid_to` e versão/origem. `data_origin` é obrigatório e vale `simulated` em todos os registros do cenário local.

Os conceitos são tipos separados: `FireDetection` é observação de anomalia térmica; `FireDanger` é classificação de condição ambiental; `DecisionPriority` é resultado de política provisória; histórico de decisão e ação humana permanece separado. A UI usa os termos “detecção orbital não confirmada” e “prioridade demonstrativa”. Não usa “incêndio confirmado” para foco orbital. Uma prioridade demonstrativa não cria alerta operacional nem despacho. Não haverá alerta crítico experimental no cenário inicial.

Zod valida esquema, coordenadas, origem, versões e tempos. Para dados disponíveis numa resposta `as_of`, vale `observed_at <= available_at <= as_of`; uma observação que viole a regra rejeita a resposta. Dados incompletos ou com qualidade baixa exibem “dados insuficientes” e não recebem prioridade calculada artificialmente. `reason_codes` são códigos estáveis acompanhados de textos legíveis, sem alegação de explicação SHAP no MVP.

As geometrias dos talhões são GeoJSON em WGS84 com `srid: 4326`, versão, período de validade e `area_m2`. A geometria de uma versão não é sobrescrita no cenário. A distância da detecção ao talhão é medida no sistema projetado UTM adequado à fazenda demonstrativa, em metros, até o polígono (zero se o ponto estiver dentro). A UI não calcula distância diretamente de graus. O contrato HTTP aceita distância já calculada pelo backend com método e unidade explícitos.

## Experiência

No desktop, o mapa ocupa a área principal. Um HUD compacto reúne busca, filtros, controles de camadas e prioridades. Selecionar talhão no mapa ou na lista abre painel lateral contextual sem mudar de página. O painel mostra identificação, prioridade, FireDanger, detecção mais próxima e distância quando disponíveis, meteorologia simulada, horários, qualidade, fontes, `reason_codes`, histórico demonstrativo e texto de protocolo condicionado a decisão humana.

As camadas de talhões, detecções e sensores têm controles independentes. Detecções alternam entre pontos e heatmap sem duplicar seu significado. Talhões são coloridos por `FireDanger`; a prioridade aparece como atributo distinto no HUD e no painel. A seleção de fazenda e período mantém os parâmetros do gateway visíveis. Pesquisa por nome ou identificador foca e seleciona o talhão.

Em telas pequenas, o mapa continua visível como plano principal e os painéis viram bottom sheets. Há alvos de toque acessíveis, rótulos textuais para cores e navegação por teclado nos controles. Estados de carregamento, ausência de dados, erro de API e falha do mapa têm mensagens específicas. Não há ação de confirmação de incidente, despacho ou alteração de alerta nesta entrega.

## Cenário demonstrativo

O repositório traz uma fazenda fictícia, poucos talhões e observações determinísticas suficientes para mostrar perigo baixo, moderado, alto e dados insuficientes. O cenário possui `as_of` fixo e apresenta um aviso persistente “Dados simulados — demonstração”. Todos os registros têm `data_origin=simulated`. O histórico é demonstrativo e não sugere ocorrência validada em campo. O cenário é pequeno o bastante para ser auditável em testes.

## Segurança e erros

O frontend não contém segredo, credencial de mapa privada ou conexão direta com banco. A URL base é configuração pública; o backend futuro será responsável por autenticação, identidade de tenant, autorização, Row-Level Security e auditoria. No modo HTTP, um erro de contrato nunca é convertido em mapa aparentemente válido. Mensagens ao operador distinguem indisponibilidade, ausência legítima de dados e dado insuficiente.

## Critérios de aceitação e verificação

1. `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm lint`, `pnpm typecheck` e `pnpm build` passam localmente e no CI.
2. O mapa abre com imagem base, talhões e detecções do cenário; controles de camada e modo heatmap funcionam.
3. Busca e seleção por mapa ou lista chegam ao mesmo painel; o mapa permanece visível em desktop e mobile.
4. Toda visualização do cenário indica que os dados são simulados; detecção orbital nunca aparece como incêndio confirmado; prioridade não se confunde com `FireDanger`.
5. Testes rejeitam resposta com `available_at > as_of` ou `observed_at > available_at` e cobrem ausência/erro de dados.
6. Teste de geometria confirma distância métrica pelo CRS projetado, inclusive ponto dentro do talhão; nenhuma função usa graus como metros.
7. Testes de interface cobrem seleção, pesquisa, alternância de camadas e painel responsivo. Um teste de ponta a ponta verifica a jornada principal com dados simulados e sem dependência do serviço externo de tiles.
8. Configurar `VITE_FIREOPS_API_URL` aciona o adaptador HTTP; um contrato inválido mostra erro e não ativa fallback silencioso.

## Entregáveis e sequência posterior

Esta entrega inclui código, fixtures, documentação de execução, contrato versionado, documentação de arquitetura/segurança pertinente, decisão arquitetural inicial e CI. O próximo subprojeto deverá criar a API e persistência tenant-aware com dados versionados; depois virão ingestões reais, shadow mode e validação de thresholds. Cada mudança semântica ou estrutural futura segue ADR, análise de impacto e atualização de `PROJECT_MEMORY.md`.
