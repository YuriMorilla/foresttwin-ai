# Estudo INPE/MS — método, proveniência e reprodução

Estado em 2026-10-16: pipeline e visualização implementados; estudo retrospectivo de detecção orbital, **G2 não atingido**. A [ADR 0002](../adr/0002-inpe-ms-research-slice.md) registra decisão, alternativas, impacto, migração e rollback. `PROJECT_MEMORY.md` mantém autoridade canônica.

## Pergunta e população

Calendário e geografia municipal estática melhoram a estimativa de haver ao menos uma detecção orbital do satélite de referência INPE nas próximas 72 horas, frente à prevalência sazonal? A unidade é **município × dia UTC**, sem atribuição a talhão, empresa ou plantio. O alvo `label_fire_detection_72h` vale 1 quando uma detecção elegível associada ao município ocorre em `(t,t+72h]`; `t` é 00:00 UTC. Não é um alvo de incêndio confirmado.

As duas malhas têm 79 municípios. A reserva espacial inclui Três Lagoas e a união de municípios de MS que a tocam por fronteira ou vértice (`touches`) em 2019 ou 2023. Ela é excluída de todo ajuste e seleção:

| Município | Código IBGE | Detecções exibidas 2025 | Labels positivos / 362 dias |
| --- | --- | ---: | ---: |
| Água Clara | 5000203 | 9 | 24 |
| Brasilândia | 5002308 | 8 | 19 |
| Inocência | 5004403 | 7 | 14 |
| Selvíria | 5007802 | 22 | 12 |
| Três Lagoas | 5008305 | 39 | 48 |
| Total | | 85 | 117 |

Os 117 labels usam janelas sobrepostas; não são 117 incidentes independentes nem a contagem dos pontos do mapa.

## Fontes e evidência temporal

Os links e os hashes exatos estão na tabela de proveniência abaixo e em [`public/study/manifest.json`](../../public/study/manifest.json). Cada ZIP bruto fica em `research/data/raw/<sha256>/original.zip`, com manifesto append-only `manifest.jsonl`, fora do Git. Arquivos idênticos reutilizam a primeira obtenção registrada; bytes novos criam outra versão. Metadados HTTP são evidência do arquivo selecionado, sem provar disponibilidade histórica por linha.

O [FAQ oficial INPE](https://terrabrasilis.dpi.inpe.br/queimadas/portal/pages/secao_informacoes/faq/) contextualiza o satélite de referência. A [documentação técnica INPE](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/documentos/Curadoria-Governanca-Dados-FocosFogoAtivo.pdf) descreve a coordenada como centro do pixel, que pode diferir do local exato do fogo. `data_pas` é passagem, não publicação. As fontes são atribuídas a INPE Programa Queimadas e IBGE; o manifesto registra fonte pública oficial e a necessidade de verificar termos de reutilização, sem inventar uma licença universal.

O `Last-Modified` preservado da malha 2019 é `2020-05-20T13:01:00Z`, anterior ao treino; o da malha 2023 é `2024-12-15T21:17:59Z`. O arquivo INPE 2024 registra `2025-06-06T13:13:55Z`, e é excluído do ajuste para evitar seu uso no início de 2025. Outros arquivos anuais também têm disponibilidade retrospectiva: nenhum foco histórico entra como feature. O snapshot adota primeira obtenção completa como `available_at=ingested_at`; seu `as_of=2026-10-16T01:21:49.813874Z` é contexto de obtenção, não última passagem nem replay operacional.

## Processamento e qualidade

1. Baixar catálogo fixo HTTPS oficial, validar tamanho/tipo/ZIP e hash; preservar bytes originais.
2. Validar esquema, codificação e UTC por ano, filtrar MS, deduplicar identificador e auditar. Os cinco arquivos reais têm `id_bdq,foco_id,lat,lon,data_pas,pais,estado,municipio,bioma`, codificação UTF-8 e zero duplicatas/linhas inválidas aceitas silenciosamente. Contagens MS: 2021=9377, 2022=2368, 2023=4529, 2024=13041, 2025=1844.
3. Validar código IBGE, CRS e polígonos. Origem IBGE `EPSG:4674`; área/centroide em `EPSG:6933`, centroide transformado para longitude/latitude WGS84. Features/labels usam 2019; mapa usa 2023. Associação usa `covers` na geometria original; menor código IBGE vence em borda. Nomes INPE são preservados para auditoria, nunca chave de associação.
4. Simplificar só a geometria de exibição, preservando topologia a 100 m em EPSG:6933; exibir EPSG:4326. Nunca usar graus como metros.
5. Construir painel e validar splits, features autorizadas, unicidade e cobertura anual; ajustar/avaliar e publicar somente bundle completo validado.

Nos quatro anos do modelo, 18118 focos se associam à malha 2019, com 194 divergências de nome; zero sem associação, inválidos ou em borda. Em 2025, as duas malhas associam todos os 1844 pontos, com 21 divergências de nome em 2019 e 23 em 2023. Há duas mudanças de código entre versões (`5007505` → `5001508`), com IDs/hashes preservados em `audits.cross_version`. `map_quality_records` preserva as 23 divergências estaduais. Essas auditorias não confirmam o fogo em campo nem corrigem silenciosamente a fonte.

## Dicionário e contratos

| Grupo/campo | Significado e regra |
| --- | --- |
| Observação `id`, `source_id`, `asset_sha256` | Identidade da detecção, fonte anual e SHA-256 do ZIP; `kind=orbital_unconfirmed`, `data_origin=external`. |
| `observed_at` / `available_at` / `ingested_at` | Passagem UTC / primeira obtenção completa / mesma obtenção; `observed_at <= available_at <= snapshot.as_of`. |
| `latitude`, `longitude`, `municipality_code` | Coordenadas WGS84 do centro do pixel e associação espacial versionada; código de sete dígitos. |
| `source_municipality`, `source_disagreement`, `on_boundary` | Texto original e flags de qualidade; não são ground truth. |
| Município `code`, `name`, `geometry_version`, `srid`, `area_m2` | Malha versionada, geometria de exibição, SRID 4326 e área original calculada em EPSG:6933. |
| Painel `municipality_code`, `as_of`, `label_fire_detection_72h`, `split` | Uma linha por município/corte diário UTC, label binário e partição validada. |
| `month`, `day_of_year`, `day_of_week` | Calendário conhecido no corte, com weekday 0=segunda. |
| `area_m2`, `centroid_longitude`, `centroid_latitude` | Atributos estáticos da malha 2019; centroide calculado em projeção, depois transformado para WGS84. |
| Prediction | Probabilidade, `as_of`, horizonte, versões/hashes de modelo/dataset/fontes, política experimental, qualidade, reason codes e limite de incerteza; só no relatório completo local. |
| Métricas | `pr_auc` é average precision (integral em degraus); Brier é erro quadrático de probabilidade. Confusão armazena TN/FP/FN/TP; precisão/recall indefinidos ficam `null`. |
| Artefatos | `schema_version=1.0`, `artifact_kind`, `artifact_version`, `build_id`, `data_origin=external`; versões são hashes de conteúdo, distintas do SHA-256 dos bytes finais. |

`public/study/ms-2025.json` contém cinco municípios, 85 pontos, fontes, recorte e auditorias. `evaluation-2025.json` contém modelo/scaler JSON, baseline, seleção, métricas, calibração, erros e conclusão, sem as 28598 previsões individuais. `manifest.json` vincula fontes e hashes dos dois arquivos. O navegador valida ambos com Zod e exige `build_id` igual, fontes e recorte consistentes. Falha HTTP, de contrato ou versão gera indisponibilidade explícita. Estudo MS tem filtro de datas de passagem de 2025; o demo usa outro contrato e permanece `simulated`. Não se herdam FireDanger, DecisionPriority ou alertas do demo.

## Partições e avaliação

O painel tem 108962 linhas. Os últimos três dias de cada ano são excluídos: `t+72h` precisa permanecer estritamente antes do primeiro instante do arquivo seguinte. Assim, os cortes de 2025 são de `2025-01-01T00:00:00Z` a `2025-12-28T00:00:00Z`. 2024 é baixado e auditado, mas não entra no painel nem nos seis hashes de fonte da avaliação.

| Partição | Anos / população | Linhas | Positivos | Negativos |
| --- | --- | ---: | ---: | ---: |
| train | 2021–2022 / 74 municípios fora da reserva | 53576 | 5508 | 48068 |
| validation | 2023 / mesmos 74 | 26788 | 2707 | 24081 |
| temporal_test | 2025 / mesmos 74 | 26788 | 2040 | 24748 |
| spatial_test | 2025 / cinco reservados | 1810 | 117 | 1693 |

Baseline mensal: `(positivos_treino_no_mês+1)/(amostras_treino_no_mês+2)`, sem ajuste em validação/teste. Regressão logística L2/lbfgs usa seno/cosseno anuais (período 365.25), seno/cosseno semanais (7), log natural da área e centroide. StandardScaler e coeficientes são ajustados só no treino. A grade `C=[0.01,0.1,1,10]` minimiza Brier em 2023 com desempate pelo menor C; selecionou `0.01`. Não há refit em 2023. Seed 42.

Cada predictor tem limiar experimental escolhido por máximo F1 de validação, com desempate pelo maior limiar: modelo `0.18435975971962898`, baseline `0.09358417752050169`. O orçamento seleciona cinco municípios por dia **no estado inteiro**, depois calcula os resultados de cada split; empate por código crescente. Não seleciona cinco dentro de cada split. Limiares e configurações foram congelados antes de avaliar 2025; não constituem política operacional.

| Teste / predictor | n / positivos / prevalência | AP | Brier | ECE |
| --- | --- | ---: | ---: | ---: |
| Temporal / modelo | 26788 / 2040 / 0.076153502 | 0.189831624 | 0.069472457 | 0.026616924 |
| Temporal / baseline | 26788 / 2040 / 0.076153502 | 0.105509121 | 0.070665861 | 0.026831572 |
| Espacial / modelo | 1810 / 117 / 0.064640884 | 0.064886784 | 0.063081989 | 0.033212805 |
| Espacial / baseline | 1810 / 117 / 0.064640884 | 0.078808649 | 0.062908409 | 0.038344190 |

| Teste / predictor | TN / FP / FN / TP no limiar | Precisão / recall no limiar | Seleções top-5 / precisão / recall |
| --- | --- | --- | --- |
| Temporal / modelo | 22366 / 2382 / 1470 / 570 | 0.193089 / 0.279412 | 1810 / 0.227624 / 0.201961 |
| Temporal / baseline | 10694 / 14054 / 628 / 1412 | 0.091297 / 0.692157 | 1448 / 0.071133 / 0.050490 |
| Espacial / modelo | 1641 / 52 / 116 / 1 | 0.018868 / 0.008547 | **0 / null / 0** |
| Espacial / baseline | 709 / 984 / 56 / 61 | 0.058373 / 0.521368 | 362 / 0.066298 / 0.205128 |

O modelo melhora AP e Brier temporais, mas piora ambos espacialmente. Encontra somente 1 dos 117 labels positivos regionais no limiar e não aloca nenhuma seleção top-5 à reserva. **A generalização regional não foi demonstrada e G2 não foi atingido.** O desempate geográfico do baseline sazonal também limita a interpretação de seu ranking.

Calibração usa faixas de probabilidade de largura 0.1. Incerteza usa 200 reamostragens determinísticas de 26 blocos temporais de 14 dias, com todos os municípios do bloco; as 200 foram válidas. Intervalos de 95%:

| Teste / predictor | AP | Brier |
| --- | --- | --- |
| Temporal / modelo | [0.134469, 0.248904] | [0.060024, 0.079120] |
| Temporal / baseline | [0.077400, 0.133978] | [0.059291, 0.082642] |
| Espacial / modelo | [0.040973, 0.102452] | [0.036861, 0.090331] |
| Espacial / baseline | [0.040032, 0.160505] | [0.037379, 0.090189] |

Os intervalos condicionam no modelo já ajustado; não cobrem seleção/ajuste nem dependência além dos blocos e não são teste pareado de significância. Testes vazios/uma classe reportam status e métricas indisponíveis. Erros descritivos têm 12 linhas mensais e 74 municipais no teste temporal ou cinco no espacial para cada predictor. Janeiro–março concentram 75 dos 117 labels regionais; Três Lagoas tem 48, com só um TP no limiar. Essas diferenças não identificam causas.

## Reproduzir e verificar

Requer uv e Python 3.13 (obtido por uv), Node LTS e pnpm. Da raiz:

```sh
uv sync --project research --locked --python 3.13
uv run --project research pytest research/tests -q
uv run --project research python -m foresttwin_study build --repo-root .
pnpm install --frozen-lockfile
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test
git diff --check
```

O comando único de build faz ingestão oficial, auditorias, painel, avaliação e exportação. Requer internet para os sete downloads e espaço para brutos/relatórios. Conteúdo e manifesto de obtenção iguais produzem artefatos iguais no ambiente travado; outro primeiro download altera metadados/versões e isso deve ser registrado. O lock de publicação evita construtores simultâneos. Toda validação termina antes da troca do diretório público. Uma falha de instalação restaura o bundle anterior; no Windows há breve intervalo sem diretório entre renomes e não há garantia de crash recovery. Nunca misturar arquivos de builds distintos.

Versões completas em `research/data/builds/<build_id>/` preservam `full-evaluation.json`, auditoria do dataset, qualidade de associação 2019 e cópia do bundle. Mudanças de versão não apagam anteriores. Hashes diferentes de uma inspeção antiga de CSV podem decorrer de roundtrip float; os hashes abaixo pertencem ao build direto das fontes, não devem ser substituídos por valores de versões antigas.

A CI executa `uv sync --project research --locked --python 3.13` e testes com `--locked`, além de `pnpm install --frozen-lockfile`, test/lint/typecheck/build. Não baixa fontes oficiais na CI; fixtures testam erros, idempotência, leakage, geometria, métricas e exportação. Playwright é gate local documentado e usa o JSON público real para a página do estudo. `research/.venv/**` é ignorado pelo ESLint, pois dependências Python não são código frontend.

## Limites e segurança

Só dados públicos, sem credenciais, geometrias corporativas, incidentes privados ou decisões operacionais. O browser lê JSON reduzido, sem banco ou ZIP bruto. Ingestão restringe hosts/redirects HTTPS oficiais, tamanho comprimido a 100 MB por fonte, total descomprimido a 2 GB, razão a 1000 e até 1000 membros; rejeita travessia de caminho, links simbólicos, ZIP criptografado, membros duplicados, esquema ou geometria inválida. Não executa arquivos nem carrega pickle. SHA-256 assegura rastreabilidade, não confirmação de campo ou autenticidade criptográfica do provedor.

Não há ground truth de campo, tempo real histórico demonstrado, meteorologia, precisão por talhão, incêndio confirmado, área queimada, dano ou perda evitada. Não há limiar operacional validado, API autenticada, RLS, alertas persistidos ou prontidão para produção. A migração exige desenho novo, teste futuro independente e gates do produto; o rollback e a preservação de evidência seguem a ADR 0002.

## Proveniência do bundle publicado

Build ID: `e1e7ab43e44770ace297edacfc7234e2f7c92ed9a7e35b5edcdf695eb163d7e6`. Hashes verificados contra bytes brutos e JSON por SHA-256 em 2026-10-16.

| Fonte / URL oficial | SHA-256 bruto | Primeira obtenção UTC |
| --- | --- | --- |
| [ibge-ms-2019](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/ms_municipios.zip) | `f5bef169a9a32f9fb93f8869c4032138233e3269d8b2d42e119d9d0e6b1cbe1f` | `2026-10-16T01:21:46.820850Z` |
| [ibge-ms-2023](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2023/UFs/MS/MS_Municipios_2023.zip) | `33bd880f2d996c62fc967d4fa4472deb493ab5c1d4bdc5bc4f36c50fb7830534` | `2026-10-16T01:21:49.813874Z` |
| [inpe-ref-2021](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_2021.zip) | `9edeb229c078b98df37d17b460bed74a0d13bd0688a530386ca815ba2f8a68e6` | `2026-10-16T01:14:27.670121Z` |
| [inpe-ref-2022](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_2022.zip) | `75538cbfb99bbbe543cb786d7b8f7650537a1333327f8bf17cda7178c01878ea` | `2026-10-16T01:14:28.491874Z` |
| [inpe-ref-2023](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_2023.zip) | `4cc635d1adf1a7f59d18640ff13a8779cb3b0f2aecbc867dacc86959d892b880` | `2026-10-16T01:14:29.211287Z` |
| [inpe-ref-2024](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_2024.zip) | `a2cec2f67483a4a95956a471d5cbdb7b3cbd93b21c9b87c845a649ef89abf4e1` | `2026-10-16T01:14:30.008850Z` |
| [inpe-ref-2025](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_2025.zip) | `63b144c47279991dca0f2007e23e15b4a932355b6c93d033d81a245a8eab56ca` | `2026-10-16T01:14:30.760585Z` |

| Artefato público | SHA-256 dos bytes | Versão de conteúdo |
| --- | --- | --- |
| `evaluation-2025.json` | `1d6b3b16f96e5db2649acde909431aabe33b413ec4580681ec112f726a1eb002` | `28b19e848cd7a5ebd21d53ce1294b6204e469b01e8fee241d14aec0f954bd1f8` |
| `ms-2025.json` | `cd6f22522f1dea0031040a53b537c01e6065d2a54df0ed668ffa43216a6deb1b` | `a7cb1fcc95a80b730b1cc2c01983486282434aa44fd8f22605ee5b6809563486` |

Dataset SHA-256: `2fe56d490f00a452fdc80d6bf6b988a999b53a727b98ef291b371fd8da365c94`.

Modelo SHA-256: `c1a442a8183e0d987218b6f013d649eddb25e03b5a067724ade8db0a097e2ba1`.

Manifesto de fontes da avaliação (seis chaves/hashes, sem 2024): `6c1f74eacc9b2513f50c5c53d12ccb07d990e8f1729b29ad72806b207e163229`.

Manifesto de fontes do snapshot (sete registros com metadados de obtenção): `c449de4c1b6fa546694dd505c0003b8ad912b9120e59fbce153071b03bdd72d0`.
