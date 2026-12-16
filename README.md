# ForestTwin AI

Monitor regional de detecções orbitais de foco de calor em Três Lagoas, Água Clara, Brasilândia, Inocência e Selvíria (MS). Integra detecções INPE, contexto de silvicultura MapBiomas e meteorologia GFS/INMET, e mantém uma previsão experimental de 72 h. São três áreas:

- **Mapa** — o que aconteceu e o que está acontecendo: 24 h, 7 dias, 30 dias ou um ano de 2021 a 2026 (até hoje), com camadas de detecções, clima e plantios.
- **Previsão** — o que pode acontecer nas próximas 72 h, por município, com a comparação honesta contra a referência de calendário e a ficha do modelo (calibração por período com intervalos).
- **Decisão** — o que fazer com isso: risco por célula de 1 km dentro dos plantios, valor exposto em R$ e ações de prevenção sob orçamento (estimativa/hipótese), reprodução de dias de 2025, registro de ocorrências de campo (CSV), relatório em PDF e a demonstração com dados simulados.

> **Detecção orbital não confirma incêndio, dano ou área queimada.** Dado simulado (Demonstração, na área Decisão) não é validação de campo.

![Mapa com as detecções de 2025](docs/assets/historico.png)

## Como rodar

```powershell
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1 --port 5173
```

Abra http://127.0.0.1:5173/. O **Mapa** de 2021 a 2025 funciona só com o frontend; 2026 (até hoje) vem de `pnpm collect:year`, que baixa os arquivos mensais e diários do INPE. Os períodos recentes do Mapa (`/?view=map&period=7d`) e a **Previsão** (`/?view=forecast`) leem snapshots que os coletores publicam em `public/runtime/` (fora do Git); sem coletor aparece um estado vazio. Para ver os últimos snapshots reais versionados como fixtures, execute `pnpm runtime:fixtures`. Os coletores (`pnpm monitor:inpe`, `pnpm monitor:forecast`, `pnpm monitor:point-weather`, `pnpm monitor:cells`) exigem `uv sync --project research --locked --python 3.13`. Para rodá-los em horários fixos, deixe `pnpm collect:schedule` aberto; o cabeçalho mostra há quanto tempo cada fonte foi atualizada e avisa se a última coleta falhou.

## Limitações

- Pontos são detecções orbitais, sempre não confirmadas; ausência de detecção ou de arquivo não significa ausência de fogo.
- A Previsão 72 h é experimental, para detecção orbital municipal, não ignição ou incêndio. O modelo completo GFS/INPE não superou calendário + município em AP/Brier no teste exploratório 2025; 86,19% das janelas selecionadas no limiar foram falsamente positivas. Janelas sobrepostas não são alertas independentes. A validação prospectiva está pendente. A v2 com variáveis de seca (chuva acumulada, dias sem chuva, Índice de Monte Alegre, VPD) também não superou calendário + município no mesmo teste e roda só em sombra ([ADR 0007](docs/adr/0007-drought-features-v2-shadow.md)).
- O estudo original preserva teste temporal e espacial: melhora temporal, piora espacial e **G2 não atingido**. INMET exploratório melhora AP regional, mas piora Brier.
- Arquivos históricos não provam disponibilidade individual no passado. Contextualizar o tempo após uma detecção não valida previsão de fogo.
- Meteorologia GFS é estimativa de grade, não medição de estação nem explicação causal. Resposta INMET vazia é indisponibilidade, nunca chuva zero.
- O risco por célula de plantio é experimental, para detecção orbital em 72 h. **Nenhum conjunto de variáveis (focos vizinhos, chuva ERA5, vegetação Sentinel-2, paisagem OSM, completo) superou calendário + município no teste 2025** com IC 95% em AP e Brier; com 118 células-dia positivas em 3,4 milhões, os intervalos são largos; das 10 células de maior chance por dia nenhuma teve detecção em 2025, e das 50, 3 em 17.950 escolhas ([ADR 0011](docs/adr/0011-plantation-cell-risk.md), [ADR 0016](docs/adr/0016-plantation-display-urban-exclusion.md)). O VIIRS do FIRMS só funciona com chave própria (`FIRMS_MAP_KEY`), aparece no Mapa como camada separada dos últimos 5 dias e não entra no modelo ([ADR 0015](docs/adr/0015-viirs-firms-map-layer.md)).
- Ocorrências de campo ficam só no navegador, servem para validação e não entram no treino; poucas ocorrências não permitem concluir nada sobre acurácia. O relatório em PDF é exploratório e não autoriza ação operacional.
- Valor exposto e ações sob orçamento são **estimativa/hipótese**: o preço vem do IBGE (PEVS 2024), mas volume por hectare, fração perdida, custos e efetividade de rondas e torres são hipóteses; o aceiro usa um estudo de simulação de Portugal. A chance anual somada espera 76 células com detecção contra 39 observadas em 2025, então a exposição está inflada. Não é recomendação operacional ([ADR 0013](docs/adr/0013-exposed-value-and-budgeted-actions.md)).
- A Demonstração da área Decisão usa telemetria simulada e um talhão fictício; o selo "Dados simulados" fica sempre visível.
- O clima no Mapa é estimativa GFS nas sedes municipais, só nos períodos recentes.
- Não há autenticação, tenancy, despacho, entrega externa de alertas ou prontidão para produção. A coleta contínua depende de processos e computador ligados.

## Documentação

- [Operação, coleta e verificação](docs/OPERACAO.md)
- [Arquitetura](ARCHITECTURE.md) · [Segurança](SECURITY.md) · [Modelo de domínio](docs/domain/DOMAIN_MODEL.md) · [ADRs](docs/adr/)
- Pesquisa: [estudo original](docs/research/INPE_MS_STUDY.md), [meteorologia INMET](docs/research/WEATHER_EXPERIMENT.md), [previsão contínua](docs/research/CONTINUOUS_FORECAST.md), [monitor INPE](docs/research/LIVE_INPE.md), [contexto meteorológico das detecções](docs/research/DETECTION_WEATHER.md), [silvicultura](docs/research/MAPBIOMAS_CONTEXT.md), [risco por célula](docs/research/CELL_RISK.md)

## Licença

[MIT](LICENSE)
