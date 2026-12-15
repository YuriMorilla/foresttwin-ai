# ADR 0011 — Risco por célula de plantio

- Estado: aceita (exploratória)
- Data: 2026-12-15
- Complementa: ADR 0005 e 0007 (previsão municipal), ADR 0010 (área Decisão)

## Contexto

O pedido da fase 2 (Bloco B) foi prever por célula dentro dos plantios, em vez de por município. Também pediu variáveis novas disponíveis até o instante da previsão: chuva acumulada, vegetação Sentinel-2, distâncias OSM e focos vizinhos. O VIIRS do FIRMS entra como fonte separada e a área queimada do MapBiomas Fogo como rótulo. A validação temporal continua a mesma, com o mesmo critério honesto contra a referência de calendário.

## Decisão

**Unidade e alvo.**
- **Unidade:** célula quadrada de 1 km na grade UTM 22S (EPSG:32722) × dia.
- **Emissão:** meia-noite local, 04:00 UTC.
- **Alvo:** ao menos uma detecção orbital do satélite de referência do INPE (`focos_br_ref`) dentro da célula em (emissão, emissão + 72 h].
- **O que o alvo não é:** incêndio confirmado, área queimada ou dano.

**Grade.**
- Células com pelo menos 10% de silvicultura no mapa MapBiomas 2025 (classe 9), com centro dentro de um dos cinco municípios do estudo: 12.028 células.
- O tamanho de 1 km é configurável (`--cell-size`). É fino o bastante para nomear um talhão e não é mais fino que o erro de localização de uma detecção orbital (de 375 m a 1 km).
- **Elegibilidade por ano:** uma célula conta no ano Y só se tinha pelo menos 10% de plantio no mapa de Y − 1, amostrado em z10 (cerca de 143 m). Assim a grade de 2025 não olha para trás com informação posterior.

**Divisão temporal.**
- Treino em 2021–2022, validação em 2023 e teste em 2025, como no estudo municipal. O arquivo INPE de 2024 não faz parte do estudo.
- C, conjunto exportado e limiar vêm só da validação. O teste de 2025 já tinha sido examinado nos estudos municipais, por isso o resultado é exploratório.

**Variáveis.** Uma só função, `cell_features(as_of, sources)`, serve ao treino e à emissão ao vivo, com teste de igualdade. Cada entrada é cortada na sua própria defasagem de publicação:

| Grupo | Variáveis | Fonte e corte |
|---|---|---|
| Calendário + município (referência) | dia do ano (seno/cosseno), município | — |
| Focos vizinhos | contagem a 5 km em 24 h e a 10 km em 72 h; distância ao foco mais próximo em 72 h (teto de 50 km) | INPE referência, só focos observados até 3 h antes da emissão; abstém se a coleta não cobre a janela |
| Chuva | soma de 7 e 30 dias; dias secos seguidos (< 1 mm, teto de 60) | ERA5 (reanálise) via Open-Meteo, em nós de 0,5°, até 7 dias antes da emissão (o arquivo chega com 5–6 dias de atraso) |
| Vegetação | NDVI, NDMI e idade da cena | Sentinel-2 L2A (Earth Search, COGs públicos), cena com menos de 20% de nuvem, pixels SCL 4/5, pelo menos 50% válidos na célula, adquirida mais de 24 h antes e com até 60 dias |
| Paisagem | fração de plantio do ano anterior; distância a rodovia principal e a área urbana | MapBiomas; OpenStreetMap (Overpass) |

- **Chuva.** O pedido citava CHIRPS ou ERA5-Land. O Open-Meteo devolve precipitação nula para `era5_land`, e o CHIRPS só existe como rasters globais diários. O estudo usa então ERA5, da mesma família de reanálise, e o rótulo é "estimativa de modelo".
- **Dado ausente.** Continua NaN e vira abstenção na emissão, nunca zero inventado. "Nenhum foco por perto" só vale como zero quando a coleta cobre a janela inteira.

**Fontes à parte.**
- **FIRMS VIIRS 375 m:** fonte separada (`source_id` próprio, tipo `orbital_unconfirmed`), lida da variável `FIRMS_MAP_KEY`. A chave nunca vai para log, erro ou artefato. Sem chave, a fonte fica indisponível. Não entra no modelo nesta versão.
- **MapBiomas Fogo mensal:** rótulo secundário, "área queimada mapeada no mês". É avaliado à parte (AP por célula × mês) e nunca usado no treino nem chamado de incêndio confirmado.

**Comparação.**
- Os conjuntos `calendar`, `neighbors`, `rain`, `vegetation`, `landscape` e `full` usam as mesmas linhas de caso completo.
- Os IC 95% vêm de bootstrap pareado em blocos de 14 dias, com pesos por linha, porque há milhões de células-dia e poucas centenas de positivos.
- **Critério:** um conjunto supera o calendário só se os IC 95% das diferenças de AP e de Brier excluírem zero a favor dele.
- **Treino:** usa todos os positivos e 3% dos negativos, com peso 1/0,03 nos negativos para manter a calibração.

**Publicação.**
- `public/cells/model.json`, `evaluation.json` e `grid.json` são versionados, com cópia em `research/data/builds/cells/<id>`.
- A estimativa do dia vai para `public/runtime/cell-risk.json` (fora do Git), via `pnpm monitor:cells`.
- A área Decisão mostra:
  - o mapa de células em cinco níveis fixos, com texto na legenda e hachura para "sem estimativa";
  - a lista das células de maior chance;
  - a tabela do teste com os intervalos.

## Resultado

**No teste 2025, nenhum conjunto supera calendário + município** com IC 95% excluindo zero em AP e em Brier (118 células-dia positivas em 3.399.807). Focos vizinhos, chuva e o conjunto completo têm só ganho de Brier da ordem de 10⁻⁹; vegetação e paisagem são indistinguíveis. Detalhes na seção "Resultado do teste 2025" em `docs/research/CELL_RISK.md` e `public/cells/evaluation.json`. A conclusão publicada no JSON, na interface e no README é a gerada pelo critério acima, sem ajuste olhando o teste.

## Alternativas consideradas

1. Prever por talhão com geometria de empresa: não há dado de talhão público.
2. Rótulo de área queimada como alvo principal: o MapBiomas Fogo é mensal e publicado com atraso, então não serve como alvo de 72 h. Fica como validação secundária.
3. Earth Engine para o Sentinel-2: exige conta. O STAC público com COGs não precisa de chave.

## Consequências

- **Hosts novos no transporte HTTP:**
  - `archive-api.open-meteo.com`, `prd.plataforma.mapbiomas.org`, `earthengine.googleapis.com` (tiles), `earth-search.aws.element84.com`, `overpass-api.de` e `firms.modaps.eosdis.nasa.gov`, todos pelo `http.py`.
  - Os COGs são lidos pelo GDAL só depois de o host `sentinel-cogs.s3.us-west-2.amazonaws.com` ser conferido.
- **Limites documentados:**
  - OpenStreetMap atual aplicado a dias passados.
  - Chuva em nós de 0,5°.
  - Máscara anual amostrada em z10.
  - Poucos eventos por ano, com intervalos largos.
- **Fora do escopo:** nenhuma ocorrência de campo entra no treino sem nova ADR.

## Rollback

Remover `public/cells/` e a seção da área Decisão volta ao estado vazio da ADR 0010. Os módulos em `research/foresttwin_study/cells/` não afetam os modelos municipais.
