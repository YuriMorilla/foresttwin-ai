# Previsão municipal contínua de detecção orbital em 72 horas

Esta fatia estima a probabilidade de **ao menos uma detecção orbital do satélite de referência AQUA_M-T no município em `(as_of, as_of + 72h]`**. Ela usa temperatura, umidade e vento atuais do modelo NOAA GFS, contagem recente de detecções de referência, calendário e identidade municipal. Não estima incêndio confirmado, dano, ignição ou risco de um talhão. Não cria alerta crítico nem despacho.

O modelo foi realmente ajustado e o experimento foi executado com fontes externas. O resultado **não demonstra confiabilidade operacional**: o acréscimo de meteorologia e detecções recentes não melhorou o modelo de calendário/geografia no teste exploratório de 2025; os intervalos das diferenças incluem zero. As probabilidades continuam experimentais.

## Artefatos e reprodução

- Implementação: `research/foresttwin_study/forecast_training.py` e `forecast_live.py`.
- Modelo ajustado, números e scaler JSON: `public/forecast/model.json`.
- Avaliação, fontes, hashes, cobertura, calibração e grupos de erro: `public/forecast/evaluation.json`.
- Protocolo: `public/forecast/protocol.json`.
- Hashes dos bytes publicados: `public/forecast/manifest.json`.
- Snapshot contínuo: `public/runtime/forecast-live.json` (fora do Git; ver ADR 0008 §3). Fixture de teste: `tests/fixtures/runtime/forecast-live.json`.

A versão ajustada é `gfs-reference-72h-v1`. Seu hash de conteúdo canônico é `9e0127840943fd3250e0bd28d63f72c07c1afb7db2905ecbe312c28e47eadb5c`. Calcula-se SHA-256 do JSON sem o próprio campo `sha256`, com chaves ordenadas, UTF-8, `ensure_ascii=False`, separadores compactos e proibição de NaN. O manifesto também fornece SHA-256 dos bytes dos três artefatos. Nenhum pickle é carregado.

O bundle congelado e a tabela de features, labels, partições e probabilidades retrospectivas ficam em `research/data/builds/forecast/<hash>/`, incluindo `retrospective-predictions.csv.gz`. Brutos GFS e metadados da primeira obtenção ficam em `research/data/forecast-gfs/`. Os estudos anteriores de `public/study/` e `public/weather/` são preservados.

No PowerShell, na raiz do repositório:

```powershell
uv sync --project research --locked --python 3.13
uv run --project research --locked python -m foresttwin_study.forecast_training --repo-root .
uv run --project research --locked pytest research/tests -q
```

O ajuste exige os arquivos oficiais INPE anuais 2021, 2022, 2023 e 2025 e a malha IBGE 2019 já preservados em `research/data/raw/weather-*`. O comando obtém ou reutiliza os arquivos GFS com hash verificado. Reexecutar o treinamento cria outro congelamento com o horário real de geração; não substitui silenciosamente o modelo fixado de uma coorte prospectiva.

## População, features e limites temporais

São cinco municípios: Água Clara, Brasilândia, Inocência, Selvíria e Três Lagoas. Os cinco entram no ajuste e na avaliação temporal. **Não existe teste espacial reservado nesta fatia**; ela não substitui o Estudo MS original, não resolve sua falha espacial e não atinge G2.

As labels são associadas às geometrias originais IBGE 2019. O worker usa essa mesma malha, verificada pelo hash congelado do modelo, para contar detecções e avaliar outcomes; a malha de exibição 2023 continua sendo contexto cartográfico independente. O satélite de referência dos arquivos anuais e do worker é AQUA_M-T. Outros satélites continuam visíveis no monitor, mas não entram na contagem preditiva nem na label deste modelo.

As 13 features, nesta ordem, são:

1. Seno/cosseno do mês UTC, ângulo `2π × (mês − 1) / 12`.
2. Seno/cosseno da hora UTC inteira, ângulo `2π × hora / 24`.
3. Temperatura em °C, umidade relativa em %, vento a 10 m em km/h.
4. `log1p` da contagem de detecções de referência em `(t − 27h, t − 3h]`.
5. Cinco indicadores de município, na ordem dos códigos IBGE do modelo.

A meteorologia vem do [Historical Forecast API da Open-Meteo](https://open-meteo.com/en/docs/historical-forecast-api), com `models=gfs_global`, as mesmas variáveis, pontos de referência das sedes municipais e unidades da coleta atual. É uma **estimativa de modelo em um ponto**, não medição de estação nem média municipal. Não houve substituição por ERA5 ou pelas features INMET do estudo anterior. O histórico concatena as primeiras horas de execuções arquivadas; não preserva, neste experimento, o horário de publicação original de cada execução.

Uma consulta real em Três Lagoas de 1 a 3 de abril de 2021 retornou os 72 valores de temperatura, umidade e vento. Por isso o treino começa em abril, evitando a cobertura parcial de março. A obtenção completa confirmou todas as horas elegíveis das três variáveis nos cinco municípios e quatro anos.

| Partição | Cortes horários | Quantidade |
| --- | --- | ---: |
| Treino | Abril–dezembro de 2021 e 2022 | 75.945 |
| Validação | 2023 | 43.305 |
| Teste exploratório | 2025 | 43.305 |
| Total | Mesmas linhas completas em todas as ablações | 162.555 |

As últimas 72 horas completas de cada ano são excluídas. Também são removidas as primeiras 27 horas de janeiro, quando a janela retrospectiva cruzaria um arquivo não carregado. O ano 2024 não entra neste ajuste. Os arquivos regionais contêm 154, 97, 112 e 85 detecções de referência em 2021, 2022, 2023 e 2025, respectivamente; detecções e cortes positivos são unidades diferentes. Em 2025 há 2.812 cortes positivos, prevalência de 6,4935%.

**Limite central do backtest:** os arquivos anuais INPE não demonstram que cada detecção já estava publicada em seu corte histórico. O atraso de três horas é uma hipótese exploratória explícita. O arquivo GFS concatenado também não demonstra disponibilidade histórica por registro. Logo, esta análise não é replay operacional com disponibilidade comprovada e não deve ser apresentada como backtest livre de vazamento de disponibilidade. Em execução contínua, o worker exige obtenção real anterior ao corte e preserva seus horários; não trata a hipótese retrospectiva como prova de publicação.

## Ajuste e resultados reais de 2025

O baseline mensal usa frequência de treino com suavização de Laplace. As regressões usam scaler ajustado somente no treino. A seleção de `C` entre `0,01`, `0,1`, `1` e `10` minimiza Brier na validação de 2023; todas selecionaram `0,01`. Cada limiar maximiza F1 somente nessa validação, com desempate pelo limiar mais alto. Não há ajuste de calibração ou seleção de limiar com os resultados do teste.

2025 já tinha sido examinado em estudos anteriores. Seu uso aqui é **exploratório, sem independência de teste**.

| Modelo | AP ↑ | Brier ↓ | Precisão no limiar de validação | Recall | Cortes falsos positivos |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frequência mensal | 0,155884 | 0,062980 | 13,37% | 66,68% | 12.150 |
| Calendário e município | 0,192437 | 0,058506 | 10,27% | 72,69% | 17.861 |
| Calendário, município e GFS atual | 0,190710 | 0,058668 | 10,92% | 70,52% | 16.182 |
| Calendário, município, GFS e detecções recentes | 0,189974 | 0,058774 | 13,81% | 61,88% | 10.858 |

O modelo completo tem limiar experimental `0,11456534006276886`: TP 1.740, FP 10.858, TN 29.635 e FN 1.072. **86,19% dos cortes selecionados não tiveram detecção de referência nas 72 horas seguintes.** São município-horas com janelas sobrepostas, não 10.858 alertas ou incidentes independentes. Não se deve converter esse número diretamente em carga de despacho.

Embora o modelo completo supere a frequência mensal nas estimativas pontuais, ele piora AP e Brier em relação ao calendário/município. A meteorologia atual e a contagem recente, nesta especificação, **não demonstraram ganho incremental**. Melhor discriminação que o baseline mensal também não garante calibração: a tabela de calibração e os grupos por município/mês ficam na avaliação. O ECE descritivo do modelo completo em dez faixas é aproximadamente 0,03335; há faixas pequenas e descalibradas, sem garantia individual de acerto.

Foram executadas 200 reamostragens pareadas de blocos temporais de 14 dias, mantendo todos os municípios do mesmo bloco juntos, semente 42. Os modelos ajustados ficam fixos. Os intervalos de 95% das diferenças são:

| Comparação | ΔAP | ΔBrier |
| --- | --- | --- |
| Completo − mensal | [−0,03932; 0,10302] | [−0,01563; 0,00274] |
| GFS − calendário/município | [−0,04183; 0,04014] | [−0,00065; 0,00100] |
| Recentes − GFS | [−0,02849; 0,02729] | [−0,00081; 0,00109] |

Todos incluem zero. Não há evidência robusta de melhora conjunta nessa análise. Os intervalos são condicionais aos modelos ajustados e não incorporam toda a incerteza da seleção, dependência entre blocos ou extrapolação futura. As 43.305 linhas de teste não são ensaios independentes.

Foi avaliada também a sensibilidade da entrada retrospectiva ao atraso presumido, mantendo o mesmo modelo, linhas e labels, sem reajuste:

| Atraso presumido | AP | Brier |
| --- | ---: | ---: |
| 0 h | 0,192644 | 0,058707 |
| 3 h, especificação principal | 0,189974 | 0,058774 |
| 6 h | 0,186344 | 0,058903 |

Essa sensibilidade não mede o atraso real do INPE e não autoriza escolher retrospectivamente o atraso mais favorável.

## Worker, evidência local e avaliação futura

Uma coleta única, com atualização das fontes:

```powershell
uv run --project research --locked python -m foresttwin_study.forecast_live --repo-root .
```

Coleta contínua, com ciclo de dez minutos:

```powershell
uv run --project research --locked python -m foresttwin_study.forecast_live --repo-root . --watch
```

`--no-refresh-sources` permite inspecionar apenas o cache real; não torna dados antigos atuais. O processo e o computador precisam permanecer ligados e conectados. A publicação de `live.json` é atômica, mas não constitui implantação externa com SLO. O worker publica abstenção se fontes, hashes, disponibilidade, cobertura ou limites de treino forem inadequados. Ausência de dados não vira contagem zero. A estimativa meteorológica deve estar dentro da idade permitida e ter sido realmente obtida antes da emissão.

O armazenamento local é SQLite, em `research/data/live/forecast.sqlite3`; não é um banco corporativo compartilhado. As tabelas `model_artifact`, `input_artifact`, `model_pin`, `issuance_attempt`, `forecast` e `outcome` preservam artefatos, entradas, tentativas, probabilidades e versões dos resultados. Triggers rejeitam UPDATE e DELETE. As previsões emitidas têm limite de uma por município/hora, conservando o `as_of` real da primeira emissão elegível e horizonte de exatamente 72 horas; uma tentativa posterior não reescreve essa probabilidade. Abstenções ficam nas tentativas. O primeiro modelo é fixado para a coorte; mudança de hash gera `MODEL_CHANGED_NEW_COHORT_REQUIRED`, sem apagar o histórico para forçar aceitação.

Os lotes originais INPE e suas tentativas ficam em `research/data/raw/inpe-live.sqlite3`; as estimativas meteorológicas e tentativas ficam em `research/data/open-meteo-recent/`. A evidência de entrada inclui hashes, geometria e disponibilidade efetiva. A coleta reconstitui a contagem recente pela geometria original do modelo, sem reutilizar uma seleção visual como verdade territorial.

Uma label prospectiva só pode amadurecer depois de **72 horas mais seis horas de tolerância de publicação**. Ainda é necessária cobertura completa dos lotes desse intervalo. Lacunas ou linhas de data ambígua que possam alterar o target resultam em `unscorable`, nunca em negativo presumido. Uma publicação tardia pode acrescentar uma versão de outcome; ela não altera a previsão original. O painel separa pendentes, maduros, avaliáveis e não avaliáveis, e calcula modelo/baseline sobre a mesma coorte efetivamente avaliável.

Sem classes positivas e negativas, AP permanece indefinida. No início não há resultados prospectivos suficientes; não se deve antecipar métricas ou intervalos. A avaliação contínua informa que janelas sobrepostas não são independentes e não transforma a coleta em uma alegação de confiabilidade.

O protocolo formal proposto para 2027 exige congelamento auditável de modelo/política antes do início, preservação de todas as emissões, entradas realmente obtidas no corte, análise de cobertura e comparação pareada com baseline. Incidentes de campo, orçamento aceitável de verificações e política aprovada com humanos continuam pendentes. Esta implementação coleta evidência prospectiva local; ela não fornece validação de campo, autenticação corporativa, isolamento multi-tenant, notificações externas ou aprovação operacional.

## Verificação executada

O treinamento real foi concluído e o modelo JSON foi reaberto para verificar seu hash canônico. Os bytes do modelo, protocolo e avaliação conferem com o manifesto; a avaliação aponta para o mesmo hash do modelo. A inferência portátil com scaler/coefs exportados foi executada com sucesso.

Os sete testes novos de treinamento cobrem limites de janelas, purga, normalização explícita de unidade temporal pandas, ordem de features, UTC, `log1p`, inferência/scaler JSON, unidade meteorológica, ausência de dados e métricas indefinidas. A suíte de pesquisa executada passou com 141 testes naquele ponto da implementação; novos testes do worker devem ser conferidos no gate final da entrega. Downloads oficiais e ajuste completo não são executados dentro dos testes CI.

## v2 com variáveis de seca (sombra, ADR 0007)

`gfs-reference-72h-v2` acrescenta chuva acumulada (24 h, 72 h, 7 d, 30 d), dias sem chuva (< 1 mm/dia), Índice de Monte Alegre, VPD e extremos de 24 h, calculados por `research/foresttwin_study/drought.py` com horas GFS encerradas antes de `t`. O modelo exportado continua logístico em JSON. Resultado no teste 2025 (já examinado): **nenhum conjunto supera calendário + município**; tabela completa e critério na ADR 0007.

- Treino: `pnpm research:forecast-v2` (`foresttwin_study.forecast_v2`). Brutos em `research/data/forecast-gfs-v2/`.
- Artefatos: `public/forecast/v2/{model,evaluation,protocol,manifest}.json`; bundle imutável em `research/data/builds/forecast/<sha>/`.
- Avaliação extra em `evaluation.json`: `budget_top_k_per_day` (k = 1, 2), `daily_municipality` (máxima do dia contra detecção em (fim do dia, +72 h]), `prevalence_by_split` (prevalência e ECE), `comparison_models.hist_gradient_boosting`. Rótulos horários se sobrepõem em até 71 h e os diários em 2 dias; o N efetivo é bem menor que o número de linhas.
- Ao vivo: `pnpm monitor:forecast` roda a v2 em sombra depois da v1 (`--no-shadow` desliga; `python -m foresttwin_study.forecast_shadow` roda sozinho). Coorte própria em `research/data/live/forecast-v2-shadow.sqlite3`, histórico GFS em `research/data/forecast-v2-live/`, snapshot em `public/runtime/forecast-v2-shadow.json`. A v1 continua sendo a previsão exibida.
