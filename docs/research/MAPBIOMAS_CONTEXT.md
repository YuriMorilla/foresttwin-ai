# Silvicultura MapBiomas no Estudo MS

Implementação de contexto visual da classe **9 — Silvicultura**, coleção 11, ano 2025, resolução original nominal de 30 m. A camada serve à inspeção do histórico de 2025 e à contextualização regional. Sua obtenção retrospectiva não a torna uma feature historicamente disponível para o backtest de 2021–2025.

## Aquisição real

Em 2026-11-29, os links de GeoTIFF nacional das coleções 7, 8, 9, 10 e 11 responderam HTTP 403. A própria página oficial informa suspensão dos downloads diretos. Foi usado o serviço público que atende a plataforma MapBiomas:

`https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map?subthemeKey=coverage_coverage-30m-droufo&legendKey=coverage-bypu14&year=2025&pixelValue=9&tenantId=mapbiomas`

O serviço responde uma URL de tiles Earth Engine para o asset `projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3`. A máscara recebida é exclusivamente da classe 9. O processamento valida que pixels visíveis têm a cor oficial RGB `(122, 89, 0)`, preserva bytes e SHA-256 de todos os tiles e publica a geometria derivada do mosaico. Essa integração depende das chaves de subtema/legenda da plataforma, que podem mudar.

São 255 tiles de zoom 11 cobrindo o retângulo dos cinco municípios acrescido de margem de aproximadamente 0,12 grau. A amostragem renderizada é de aproximadamente **71,6 m** na latitude central da região. A geometria mostra toda essa extensão, inclusive áreas vizinhas. As distâncias referem-se à máscara presente nesse recorte. Se o ponto estivesse mais perto da borda do recorte do que da silvicultura presente, a distância seria indefinida.

## Distâncias e interpretação

Os polígonos são extraídos da máscara amostrada em EPSG:3857 e transformados para **EPSG:32722** antes de calcular distâncias dos centros dos pixels INPE. O GeoJSON de exibição usa EPSG:4326 e simplificação de 20 m em Web Mercator, preservando topologia. As distâncias são calculadas antes dessa simplificação visual.

As distâncias são **aproximadas**, em metros, do centro do pixel INPE à máscara renderizada. Devem ser interpretadas com a incerteza do pixel orbital e da classificação/amostragem. A classe de silvicultura não identifica espécie, empresa, proprietário, talhão ou dano. A interseção de um centro de pixel com a máscara não confirma fogo no plantio.

Os 85 registros do snapshot possuem uma distância. Nesta extração, 40 centros caem dentro da máscara amostrada e nenhuma distância precisou ser censurada pela borda do recorte. Esses números descrevem sobreposição cartográfica, sem validação em campo.

## Conferência com a resolução fina (ADR 0016)

Em 2026-12-16 a máscara (zoom 11, ~72 m) foi comparada com os tiles da mesma fonte em zoom 13 (~18 m, que mostram os pixels nativos de 30 m) em 4.000 pontos sorteados na caixa −51,85 a −51,60 de longitude e −20,90 a −20,70 de latitude, ao redor de Três Lagoas: fração de plantio 24,2% contra 24,05%, concordância de 98,9%. Não há plantio no raio de 2 km do centro de Três Lagoas em nenhuma das duas. Dos 89,4 km² de área urbanizada (IBGE 2019 + OSM residencial) na região, 0,07 km² caem na máscara. O GeoTIFF nativo não foi usado porque o download direto do MapBiomas está suspenso e o Earth Engine exige conta. No mapa a camada é translúcida e aparece só a partir do zoom 9, sob as áreas urbanas.

## Reprodução

```powershell
uv run --project research --with rasterio --with pillow python -m foresttwin_study.silviculture --repo-root .
uv run --project research --with rasterio --with pillow pytest research/tests/test_silviculture.py -q
```

O cache imutável de PNGs fica em `research/data/silviculture/raw/<sha256>.png`. Cada catálogo/ano/asset recebe namespace de cache próprio. O manifesto publicado guarda os hashes, coordenadas XYZ, URLs e primeira obtenção de cada tile. O arquivo `source-configuration.json` preserva a resposta oficial que vincula o subtema ao asset, escala e anos. `public/silviculture/mask.topojson` e `manifest.json` são versionados e consumidos pela UI. Desde a ADR0008, o mapa recebe uma versão **somente de exibição** em TopoJSON (coordenadas quantizadas em grade de 1e-5 grau, erro máximo ≈ 0,56 m, arcos com codificação delta): 3,28 MB em vez de 15,3 MB. A máscara completa (`geometry_sha256`) fica preservada localmente em `research/data/silviculture/mask-<sha256>.geojson`, fora do Git, e continua sendo a base das distâncias e da cobertura. `display_geometry.derived_from_sha256` liga as duas. `python -m foresttwin_study.silviculture --repo-root . --display-from-published` refaz a versão de exibição sem acessar a rede. O navegador verifica SHA-256 da geometria de exibição, configuração e snapshot INPE antes de exibir a camada e as distâncias. Falhas são apresentadas como indisponibilidade, mantendo os demais dados do estudo acessíveis.

O script requer internet para criar um novo mapa de tiles no serviço oficial. Os bytes já baixados são reutilizados. O manifesto deve ser preservado junto com a máscara para que o hash permaneça consistente.
