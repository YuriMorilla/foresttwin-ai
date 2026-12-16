# ForestTwin AI

Monitor regional e histórico de detecções orbitais de foco de calor em Três Lagoas, Água Clara, Brasilândia, Inocência e Selvíria (MS). Integra detecções INPE, contexto de silvicultura MapBiomas e meteorologia GFS/INMET, e mantém uma previsão experimental de 72 h.

> **Detecção orbital não confirma incêndio, dano ou área queimada.** Dado simulado (Laboratório) não é validação de campo.

![Histórico de detecções de 2025 no mapa regional](docs/assets/historico.png)

## Como rodar

```powershell
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1 --port 5173
```

Abra http://127.0.0.1:5173/. O **Histórico** funciona só com o frontend. **Monitor** (`/?view=live`) e **Previsão** (`/?view=forecast`) leem snapshots que os coletores publicam em `public/runtime/` (fora do Git); sem coletor aparece um estado vazio. Para ver os últimos snapshots reais versionados como fixtures, execute `pnpm runtime:fixtures`. Os coletores (`pnpm monitor:inpe`, `pnpm monitor:forecast`, `pnpm monitor:point-weather`) exigem `uv sync --project research --locked --python 3.13`.

## Limitações

- Pontos são detecções orbitais, sempre não confirmadas; ausência de detecção ou de arquivo não significa ausência de fogo.
- A Previsão 72 h é experimental, para detecção orbital municipal, não ignição ou incêndio. O modelo completo GFS/INPE não superou calendário + município em AP/Brier no teste exploratório 2025; 86,19% das janelas selecionadas no limiar foram falsamente positivas. Janelas sobrepostas não são alertas independentes. A validação prospectiva está pendente. A v2 com variáveis de seca (chuva acumulada, dias sem chuva, Índice de Monte Alegre, VPD) também não superou calendário + município no mesmo teste e roda só em sombra ([ADR 0007](docs/adr/0007-drought-features-v2-shadow.md)).
- O estudo original preserva teste temporal e espacial: melhora temporal, piora espacial e **G2 não atingido**. INMET exploratório melhora AP regional, mas piora Brier.
- Arquivos históricos não provam disponibilidade individual no passado. Contextualizar o tempo após uma detecção não valida previsão de fogo.
- Meteorologia GFS é estimativa de grade, não medição de estação nem explicação causal. Resposta INMET vazia é indisponibilidade, nunca chuva zero.
- O Laboratório usa telemetria simulada e um talhão fictício.
- Não há autenticação, tenancy, despacho, entrega externa de alertas ou prontidão para produção. A coleta contínua depende de processos e computador ligados.

## Documentação

- [Operação, coleta e verificação](docs/OPERACAO.md)
- [Arquitetura](ARCHITECTURE.md) · [Segurança](SECURITY.md) · [Modelo de domínio](docs/domain/DOMAIN_MODEL.md) · [ADRs](docs/adr/)
- Pesquisa: [estudo original](docs/research/INPE_MS_STUDY.md), [meteorologia INMET](docs/research/WEATHER_EXPERIMENT.md), [previsão contínua](docs/research/CONTINUOUS_FORECAST.md), [monitor INPE](docs/research/LIVE_INPE.md), [contexto meteorológico das detecções](docs/research/DETECTION_WEATHER.md), [silvicultura](docs/research/MAPBIOMAS_CONTEXT.md)

## Licença

[MIT](LICENSE)
