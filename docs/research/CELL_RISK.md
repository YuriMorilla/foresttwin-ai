# Risco por célula de plantio (exploratório)

Decisão e protocolo: [ADR 0011](../adr/0011-plantation-cell-risk.md). Artefatos: `public/cells/evaluation.json`, `model.json` e `grid.json`. Código: `research/foresttwin_study/cells/`.

## O que é

- **Pergunta:** chance de pelo menos uma **detecção orbital** do satélite de referência do INPE cair em uma célula de 1 km de plantio nas próximas 72 h.
- **O que não é:** incêndio confirmado, área queimada ou dano.
- **Área:** 12.009 células com pelo menos 10% de silvicultura (MapBiomas 2025, classe 9), com centro nos cinco municípios do estudo e no máximo 5% de área urbanizada (IBGE 2019 + OSM; 19 células saíram pelo [ADR 0016](../adr/0016-plantation-display-urban-exclusion.md)).
- **Emissão:** uma por dia, à meia-noite local.
- **Divisão temporal:** treino em 2021–2022, validação em 2023 e teste em 2025.

## Por que 1 km

- **Mínimo:** o erro de posição de uma detecção orbital vai de 375 m (VIIRS) a 1 km (MODIS). Uma célula menor que isso atribuiria a detecção a um talhão vizinho por acaso.
- **Máximo:** uma célula maior que 1 km mistura plantio com pasto e áreas urbanas, e deixa de nomear um lugar de ação.
- **Outros tamanhos:** `--cell-size` gera outra grade; os caches ficam separados por tamanho.

## Fontes e cortes de disponibilidade

| Fonte | Uso | Corte |
|---|---|---|
| INPE `focos_br_ref` | alvo e focos vizinhos | foco observado até 3 h antes da emissão; abstém se a coleta não cobre a janela de 72 h |
| ERA5 (Open-Meteo, nós de 0,5°) | chuva de 7 e 30 dias; dias secos seguidos | dia local até 7 dias antes da emissão (o arquivo chega com 5–6 dias de atraso) |
| Sentinel-2 L2A (Earth Search) | NDVI, NDMI e idade da cena | cena adquirida mais de 24 h antes, com até 60 dias, menos de 20% de nuvem e pelo menos 50% de pixels válidos (SCL 4/5) na célula |
| OpenStreetMap (Overpass) | distância a rodovias e a áreas urbanas | **estado atual**, aplicado a dias passados (limitação) |
| MapBiomas Cobertura | fração de plantio e elegibilidade | mapa do ano anterior |
| MapBiomas Fogo (mensal) | rótulo secundário, só para avaliação | — |
| NASA FIRMS VIIRS 375 m | fonte separada, não usada no modelo | exige `FIRMS_MAP_KEY`; sem ela, fica indisponível |

**Por que ERA5.** O Open-Meteo devolve precipitação nula para o ERA5-Land, e o CHIRPS só existe como rasters globais diários. O ERA5 é reanálise; a interface o rotula "estimativa de modelo".

**Dado ausente é abstenção.**
- Qualquer variável ausente deixa a célula sem probabilidade, nunca com zero inventado.
- Um dia sem dado de chuva dentro da janela anula as somas daquele nó.
- "Nenhum foco por perto" só vale como zero quando a coleta cobre a janela inteira.

## Resultado do teste 2025

- **Linhas de teste:** 3.393.704 células-dia com todas as variáveis, das quais 118 positivas (prevalência de 0,0035%).
- **Linhas de validação:** 2.980.372, das quais 69 positivas.
- **Intervalos:** bootstrap pareado em blocos de 14 dias, 200 réplicas.

| Variáveis | AP | Brier | Δ AP vs calendário (IC 95%) | Δ Brier vs calendário (IC 95%) | Veredito |
|---|---|---|---|---|---|
| Calendário + município | 4,1 × 10⁻⁵ | 3,48 × 10⁻⁵ | referência | referência | — |
| + focos vizinhos | 9,6 × 10⁻⁴ | 3,48 × 10⁻⁵ | −6,8 × 10⁻⁶ a 5,1 × 10⁻² | −2,2 × 10⁻⁹ a 3,7 × 10⁻¹⁰ | indistinguível |
| + chuva (ERA5) | 6,5 × 10⁻⁵ | 3,48 × 10⁻⁵ | −4,7 × 10⁻⁶ a 1,2 × 10⁻⁴ | −9,3 × 10⁻⁹ a −2,4 × 10⁻⁹ | parcial |
| + vegetação (Sentinel-2) | 4,3 × 10⁻⁵ | 3,48 × 10⁻⁵ | −3,0 × 10⁻⁶ a 1,2 × 10⁻⁵ | 4,2 × 10⁻¹¹ a 1,8 × 10⁻¹⁰ | indistinguível |
| + paisagem (plantio, estradas, cidades; exportado) | 3,6 × 10⁻⁵ | 3,48 × 10⁻⁵ | −4,5 × 10⁻⁵ a 4,6 × 10⁻⁵ | −3,3 × 10⁻¹⁰ a 5,9 × 10⁻¹⁰ | indistinguível |
| Todas as variáveis | 3,9 × 10⁻⁴ | 3,48 × 10⁻⁵ | −1,0 × 10⁻⁵ a 8,8 × 10⁻³ | −4,2 × 10⁻⁹ a −9,7 × 10⁻¹⁰ | parcial |

**Conclusão:**
- **Nenhum conjunto de variáveis supera calendário + município** no teste 2025 com IC 95% excluindo zero em AP e em Brier ao mesmo tempo.
- **"Parcial":** só o Brier melhorou, por diferenças da ordem de 10⁻⁹. Isso vem de baixar a média das probabilidades, não de ordenar melhor as células.
- **AP de focos vizinhos e do completo:** é maior no ponto, mas o intervalo inclui zero. Na validação o completo foi o pior (AP 3,1 × 10⁻⁵ contra 6,5 × 10⁻⁵ do calendário).
- **Orçamento:** em 359 dias, as 10 células de maior chance por dia do conjunto exportado (paisagem) não tiveram nenhuma detecção nas 72 h seguintes; as 50, 3 detecções em 17.950 escolhas. O calendário teve 0 nos dois orçamentos.

O conjunto exportado (paisagem) foi escolhido pela AP de validação, antes de ver o teste. Até o ADR 0016 era focos vizinhos: tirar 19 células urbanas mudou a amostra de treino e o C escolhido, e a AP de validação de focos vizinhos caiu de 9,0 × 10⁻⁵ para 5,2 × 10⁻⁵. Com todos empatados com o calendário, essa escolha é instável. O teste de 2025 já tinha sido examinado nos estudos municipais, por isso o resultado é exploratório.

**Regularização.**
- **Grade de C:** 10⁻⁴ a 10, escolhido pela AP de validação.
- **Borda da grade:** o vencedor ficou na borda em chuva (C = 10⁻⁴), focos vizinhos, vegetação, paisagem e completo (C = 10).
- **Leitura:** com 69 positivos na validação, a escolha de C é pouco informativa.

**Rótulo secundário (área queimada mapeada no mês).**
- Avaliado por célula × mês, com a emissão do primeiro dia do mês, porque emissões posteriores já veriam a queda de NDVI após a queima.
- No teste foram 113.643 células-mês, das quais 73 com área queimada.
- AP: calendário 4,6 × 10⁻⁴; completo 4,1 × 10⁻³; focos vizinhos 2,0 × 10⁻³; os demais entre 4,5 e 8,1 × 10⁻⁴.
- É só ordenação, sem intervalo e sem ser o alvo do modelo. Não é incêndio confirmado.

## Limitações

- **Poucos eventos:** 70 a 120 células-dia positivas por ano, então os intervalos são largos e a seleção de C é instável.
- **OpenStreetMap:** é o atual; estradas e bairros novos aparecem em anos em que não existiam.
- **Chuva:** é ERA5 em grade de cerca de 0,25°, amostrada em nós de 0,5°. Não é medição local.
- **Máscara de plantio:** é anual, amostrada em z10 (cerca de 143 m por pixel). Talhões cortados ou plantados durante o ano não aparecem.
- **Sentinel-2:**
  - foi lido em resolução reduzida (cerca de 160 m);
  - células com nuvem persistente ficam sem vegetação e, portanto, sem estimativa;
  - uma cena falhou na coleta e ficou registrada em `sources.json`.
- **Alvo:** é detecção orbital do satélite de referência, não ocorrência de campo. Nenhuma ocorrência local entra no treino.

## Reprodução

```powershell
pnpm research:cells:collect   # grade, máscaras, chuva, OSM e Sentinel-2 (cerca de 1 h na primeira vez)
pnpm research:cells:train     # treino, avaliação, bootstrap e publicação em public/cells/
pnpm monitor:cells            # estimativa do dia em public/runtime/cell-risk.json
```

A emissão do dia exige o snapshot INPE de 30 dias (`pnpm monitor:inpe`) cobrindo as últimas 72 h. Sem ele, todas as células se abstêm, e a área Decisão diz qual fonte faltou.
