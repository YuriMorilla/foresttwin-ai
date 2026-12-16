# Meteorologia no ponto de detecção orbital

`foresttwin_study.point_weather` fornece contexto descritivo GFS para as coordenadas e a passagem UTC de cada detecção. Não fornece medição de estação, confirmação de incêndio, feature nova ou avaliação de modelos de fogo. O estudo original e os experimentos permanecem preservados.

## Fonte e tempo

Open-Meteo/NOAA GFS é consultado com `models=gfs_global`, `timezone=UTC` e coordenadas originais, sem substituir o ponto pela sede municipal. Passagens com até cinco dias usam `api.open-meteo.com/v1/forecast`; as anteriores usam `historical-forecast-api.open-meteo.com/v1/forecast`. Ambas recebem datas explícitas e variáveis horárias.

A [documentação do arquivo histórico](https://open-meteo.com/en/docs/historical-forecast-api) descreve uma série contínua composta das primeiras horas de execuções sucessivas. Isso não demonstra que os valores estavam disponíveis na passagem. A [documentação das variáveis](https://open-meteo.com/en/docs#hourly-parameter-definition) define precipitação como soma da hora precedente. GFS é um [modelo em grade](https://open-meteo.com/en/docs/gfs-api), com resolução distinta de um pixel orbital.

`hour_at` é a passagem truncada para a hora UTC. A série tem exatamente 25 posições entre `hour_at-24h` e `hour_at`, inclusive. Temperatura °C, umidade %, vento km/h, direção ° e precipitação mm preservam valores ausentes como `null`. Chuva de 24h utiliza as últimas 24 precipitações; a primeira das 25 posições não entra nessa soma. Uma precipitação ausente torna esse total indefinido.

Unidades incorretas, horas duplicadas, horários fora da grade, valores fora dos limites e coordenadas retornadas distantes mais de 40 km pela geodésica WGS84 geram indisponibilidade explícita. Esse limite é uma proteção de localidade, não uma alegação de medição exata no ponto. Coordenadas pedidas e retornadas permanecem separadas.

## Evidência e atualização

O snapshot atômico `public/weather/detections.json` usa `foresttwin.detection-weather.v1`, `external`, `model_estimate` e `gfs_global`. Identidade, coordenadas e passagem são verificadas antes de reutilizar um registro. `retrieved_at` preserva a primeira obtenção completa da resposta utilizada; `generated_at` informa a publicação do snapshot.

Em `research/data/detection-weather/`, `raw/<sha256>.json` conserva bytes originais; `requests/` conserva cache imutável das respostas completas; `responses/` conserva a primeira metadata de cada versão de resposta nova; `attempts.jsonl` registra aquisições em modo append-only. O cache confere SHA256 e normaliza novamente antes de publicar. O primeiro lote completo precedeu a adição de `responses/`; sua metadata imutável permanece em `requests/`. A tentativa preliminar interrompida, cujo relógio marcava início da aquisição, está preservada em `initial-clock-attempt/` e não alimenta o snapshot publicado.

Respostas completas são reutilizadas. Respostas parciais ou indisponíveis são tentadas novamente após seis horas, com novas versões preservadas e sem renovar a primeira obtenção dos mesmos bytes. O relógio da tentativa mais recente determina o intervalo de repetição. Transporte permite somente os dois hosts HTTPS, sem redirecionamentos, até 5 MB, timeout de 25 s e até duas repetições adicionais para HTTP 429. Há no máximo duas consultas paralelas.

O modo contínuo lê novamente o histórico e `public/runtime/inpe.json` a cada 120 s. Os 85 pontos históricos ficam versionados em `public/weather/detections.json` e só são regravados quando mudam; os IDs do snapshot INPE corrente vão para `public/runtime/detection-weather.json`, fora do Git; detecções recentes que saem da janela deixam o JSON público para evitar crescimento ilimitado. Brutos, hashes, metadata e tentativas permanecem no disco. O worker depende do processo e computador ligados. Falha meteorológica não altera nem confirma uma detecção orbital.

```powershell
uv run --project research --locked python -m foresttwin_study.point_weather --repo-root .
uv run --project research --locked python -m foresttwin_study.point_weather --repo-root . --watch --interval 120
uv run --project research --locked pytest research/tests -q
```

## Coleta verificada em 2026-12-02 UTC

Foram obtidos 85/85 registros completos: 2.125 posições horárias e 10.625 valores. Primeiras obtenções entre `2026-12-02T01:58:22.383460Z` e `2026-12-02T01:59:15.837839Z`. Distância máxima entre ponto solicitado e coordenada de grade retornada: 7.222,1 m. O snapshot inicial ocupa 370.990 bytes. Uma segunda execução conferiu os brutos e manteve 85/85 completos sem novas consultas. São resultados de cobertura desta coleta, sem garantia de disponibilidade futura da fonte ou validação de campo.

## Outros anos (ADR 0017)

As detecções de 2021–2024 e de 2026 têm o mesmo contexto de 25 horas, mas de outra fonte: reanálise ERA5 do arquivo histórico do Open-Meteo nos períodos fechados e GFS da API de previsão nos últimos 7 dias. Por isso os valores não são comparáveis com 2025 (previsões GFS arquivadas) nem entre si. A silvicultura usa a máscara MapBiomas do ano anterior. Arquivos: `public/study/years/weather-<ano>.json` e `public/runtime/weather-2026.json`, com hash nos manifestos; comando `pnpm research:year-context`.
