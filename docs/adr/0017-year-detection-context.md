# ADR 0017 — Clima e silvicultura por detecção em 2021–2024 e 2026

- Estado: aceito
- Data: 2026-12-16
- Revisa: ADR 0014 (o contexto por detecção existia só para 2025)

## Contexto

Desde o ADR 0014 o Mapa mostra as detecções de 2021 a 2026, mas o painel de uma detecção fora de 2025 dizia "Contexto meteorológico e de silvicultura só existe para 2025". O pedido foi gerar esse contexto para os outros anos no formato de 2025, com a fonte rotulada, aviso de que não é comparável entre anos e "indisponível" com o motivo quando faltar dado.

## Decisão

- **Clima:** para cada detecção, as 25 horas até a hora UTC da passagem (truncada para baixo, sem interpolação), como em 2025: temperatura, umidade, vento, direção e chuva.
  - **Períodos fechados:** ERA5 do arquivo histórico do Open-Meteo (`archive-api.open-meteo.com/v1/archive`, `models=era5`).
  - **Últimos 7 dias:** o ERA5 chega com cerca de 5 dias de atraso (em 16/12 ia até 10/12), então a janela que termina a menos de 7 dias usa o GFS da API de previsão do Open-Meteo (`api.open-meteo.com/v1/forecast`, `models=gfs_global`).
  - Cada registro guarda o modelo, a URL da consulta, o SHA-256 do bruto e a grade retornada. Os brutos ficam em `research/data/year-context/`.
  - A tela mostra "Estimativa de modelo · ERA5" ou "· GFS" e avisa que os valores não são comparáveis entre anos: 2025 usa previsões GFS arquivadas e os outros anos usam reanálise ERA5.
- **Silvicultura:** distância do centro do pixel INPE à máscara MapBiomas da classe 9 do **ano anterior** à detecção (2020 para 2021, …, 2025 para 2026), amostrada como a de 2025 (tiles da plataforma em zoom 11, ~72 m). 2026 usa a própria máscara completa de 2025 já publicada, conferida pelo hash. 2025 continua com a máscara de 2025 (ADR 0004), sem mudança.
- **Ausência:** valor que falta fica `null`; consulta que falha vira `unavailable` com o motivo e série vazia; distância sem máscara ou além da borda do recorte vira `null` com o motivo. Nunca zero.
- **Publicação:**
  - 2021–2024: `public/study/years/weather-<ano>.json`, versionados, com o SHA-256 dos bytes e o hash do recorte de detecções em `public/study/years/weather-manifest.json`.
  - 2026: `public/runtime/weather-2026.json` e `public/runtime/weather-manifest.json`, fora do Git, refeitos todo dia às 07:10 (job `year_context`, depois do job `year`) ou com `pnpm collect:year-context`.
  - O navegador confere o hash dos bytes e se o arquivo foi gerado para o mesmo recorte de detecções que está na tela; se não bater, não exibe.
- **Transporte:** consultas pelo `http.py` (HTTPS, hosts permitidos, sem redirecionamento, limite de tamanho, novas tentativas com espera em 429 e 5xx). A amostragem das máscaras MapBiomas passou a usar o mesmo transporte.
- Nada disso entra em modelo (`model_input: false`).

## Consequências

Resultado da coleta em 2026-12-16 (771 detecções):

| Ano | Detecções | Clima completo | Fonte | Máscara | Mediana da distância ao plantio | Dentro da máscara |
|---|---|---|---|---|---|---|
| 2021 | 154 | 154 | ERA5 | 2020 | 850 m | 38 |
| 2022 | 97 | 97 | ERA5 | 2021 | 786 m | 22 |
| 2023 | 112 | 112 | ERA5 | 2022 | 723 m | 24 |
| 2024 | 369 | 369 | ERA5 | 2023 | 562 m | 100 |
| 2026 (até 15/12) | 39 | 39 | ERA5 | 2025 | 321 m | 11 |

- Nenhuma consulta falhou e nenhuma série ficou parcial. A detecção mais recente de 2026 é de 12/10, então nenhuma janela caiu nos últimos 7 dias e o GFS não foi usado nesta coleta; ele entra quando houver detecção recente.
- Conferência: carregada pelo mesmo caminho, a máscara de 2025 reproduz exatamente as 85 distâncias publicadas de 2025 (diferença máxima 0 m).
- As medianas caem de 2021 para 2026, mas não devem ser lidas como tendência: cada ano usa sua própria máscara, e a quantidade e a posição das detecções mudam de um ano para o outro.

- A frase "só existe para 2025" saiu do painel e da barra do Mapa.
- 2025 não mudou: continua com o GFS arquivado e a máscara de 2025.
- Precipitação, temperatura e umidade de ERA5 e de GFS vêm de modelos e grades diferentes; comparar 2024 com 2025, ou o fim de 2026 com o começo, mistura fontes. O aviso fica em cada painel.
