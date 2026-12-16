# ADR 0016 — Plantios legíveis, áreas urbanas no mapa e células fora das cidades

- Estado: aceito
- Data: 2026-12-16
- Complementa: ADR 0004 (máscara MapBiomas), ADR 0011 (risco por célula) e ADR 0013 (valor exposto)

## Contexto

O pedido dizia que a camada de plantios "cobre a cidade inteira" e propunha regenerar a máscara a partir do raster nativo de 30 m. Antes de corrigir, a causa foi medida:

- **Dado:** a máscara atual (tiles da plataforma MapBiomas em zoom 11, ~72 m) foi comparada com os tiles da mesma fonte em zoom 13 (~18 m, que mostram os pixels nativos de 30 m) em 4.000 pontos ao redor de Três Lagoas. A fração de plantio foi 24,2% contra 24,05%, e os dois concordam em 98,9% dos pontos. O raster nativo em GeoTIFF não pôde ser baixado: a página de download do MapBiomas suspendeu o download direto e remete ao Google Earth Engine, que exige conta.
- **Vetorização:** no raio de 2 km do centro de Três Lagoas não há plantio, nem na máscara atual nem na de 18 m.
- **Áreas urbanas:** das áreas urbanizadas do IBGE 2019 somadas às áreas residenciais do OSM (89,4 km² na região com margem de 3 km), só 0,07 km² caem na máscara (0,08%).
- **Estilo (a causa):** o mapa não tinha base cartográfica, então o verde a 55% de opacidade numa visão regional parecia cobrir tudo, inclusive onde fica a cidade. No modo escuro a camada nem era criada: a cor vinha de `color-mix()`, o navegador a devolve como `color(srgb …)` e o MapLibre recusa esse formato.

Por isso a máscara não foi regenerada: refazer células, modelo, valor e plano por uma diferença de ~1% não se justifica. A decisão foi confirmada pelo usuário.

## Decisão

- **Estilo dos plantios:** verde translúcido (opacidade 0,35) com contorno fino, desenhados só a partir do zoom 9 (contorno a partir do 10). Abaixo disso a legenda diz "aproxime o mapa para ver". Legenda: "Plantio · MapBiomas 2025 · ~30 m".
- **Cor no modo escuro:** cores `color(srgb …)` passam a ser convertidas para `rgb()` antes de chegar ao MapLibre; outros espaços de cor caem no padrão em vez de quebrar a camada.
- **Camada de áreas urbanas:** `pnpm research:urban` junta o IBGE Áreas Urbanizadas 2019 (revisão 2022) com `landuse=residential` do OSM, recorta na região com margem de 3 km, simplifica em 5 m e publica `public/study/urban.geojson` com o SHA-256 dos bytes em `public/study/urban.json`. O frontend confere o hash antes de desenhar. A camada fica em cinza sobre os plantios, com o nome das cinco sedes. É contexto, não entrada de modelo (`model_input: false`).
- **Células fora das cidades:** uma célula de 1 km com mais de 5% da área urbanizada sai da grade. Eram 19 das 12.028. A coleta nova (`research:cells:collect`) já aplica o corte; a coleta existente foi filtrada com `--exclude-urban-only`, que remapeia os índices de vegetação e área queimada e guarda a versão anterior em `research/data/builds/cells-1000m-d7255f66771524ed`.

## Consequências

Comparação no teste 2025, antes e depois do corte (mesmo protocolo, mesmo código de treino):

| Variáveis | AP antes | AP depois | Brier antes | Brier depois | Veredito depois |
|---|---|---|---|---|---|
| Calendário + município | 4,1 × 10⁻⁵ | 4,1 × 10⁻⁵ | 3,471 × 10⁻⁵ | 3,478 × 10⁻⁵ | referência |
| + focos vizinhos | 4,1 × 10⁻⁵ | 9,6 × 10⁻⁴ | 3,471 × 10⁻⁵ | 3,477 × 10⁻⁵ | indistinguível |
| + chuva | 4,0 × 10⁻⁵ | 6,5 × 10⁻⁵ | 3,471 × 10⁻⁵ | 3,477 × 10⁻⁵ | parcial |
| + vegetação | 4,3 × 10⁻⁵ | 4,3 × 10⁻⁵ | 3,471 × 10⁻⁵ | 3,478 × 10⁻⁵ | indistinguível |
| + paisagem | 3,6 × 10⁻⁵ | 3,6 × 10⁻⁵ | 3,471 × 10⁻⁵ | 3,478 × 10⁻⁵ | indistinguível |
| Todas | 4,9 × 10⁻⁴ | 3,9 × 10⁻⁴ | 3,471 × 10⁻⁵ | 3,477 × 10⁻⁵ | parcial |

- **Conclusão inalterada:** nenhum conjunto supera calendário + município no teste 2025 com IC 95% excluindo zero em AP e em Brier.
- **Células:** 12.028 → 12.009 na grade; 11.846 → 11.828 elegíveis no teste. Os positivos do teste continuam 118 e os da validação, 69.
- **O conjunto exportado mudou de focos vizinhos para paisagem.** A escolha é pela AP de validação, e os conjuntos estão empatados com o calendário. Tirar 19 células mudou a amostra de treino; o C escolhido para focos vizinhos passou de 10⁻⁴ para 10 e a AP de validação dele caiu de 9,0 × 10⁻⁵ para 5,2 × 10⁻⁵, abaixo da paisagem (8,2 × 10⁻⁵). Isso mostra que a escolha do conjunto exportado é instável, não que a paisagem seja melhor.
- **Valor exposto (ADR 0013):** o valor total foi de R$ 10,056 bi para R$ 10,047 bi. A exposição anual com a chance do modelo foi de R$ 63,8 mi para R$ 108,6 mi, porque o modelo de paisagem fica perto do calendário: espera 128,7 células com detecção em 2025 (antes 76,4; observadas 39). A exposição com o calendário quase não mudou (R$ 107,5 mi → R$ 107,4 mi). No orçamento base de R$ 1,5 mi, a redução esperada sob as hipóteses foi de R$ 1,8 mi para R$ 3,1 mi por ano, pelo mesmo motivo.
- **Emissão diária por célula:** o modelo de paisagem não usa os focos do INPE, então hoje há estimativa para todas as células mesmo sem o snapshot de detecções. O aviso de que o ranking não superou o calendário continua na tela.
- O IBGE de 2019 e o OSM atual são aplicados a todos os anos, como as demais camadas do OSM (ADR 0011).
