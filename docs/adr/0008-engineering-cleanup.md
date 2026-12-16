# ADR0008 — Limpeza de engenharia: legado FireOps, bundle e snapshots

Status: aceita por instrução do usuário em 2026-12-14; escolhas técnicas delegadas ao agente.

Numeração: a ADR0007 ficou reservada ao modelo de previsão v2 (Bloco 1 do mesmo pedido). Esta ADR revisa a ADR0006 apenas no ponto "código legado de contratos não é apagado".

## 1. Código legado do FireOps

### Contexto

A ADR0006 retirou o FireOps da interface, mas manteve no branch ativo cerca de 1.340 linhas que nenhum módulo alcançável a partir de `src/main.tsx` importava: cenário demonstrativo, `FireOpsGateway`, adaptadores demo/HTTP, contrato `OperationalMap`, geometria projetada, distância, mapa operacional, painéis e seus testes. Esse código aumentava o custo de leitura, lint, testes e revisão sem ser executado.

### Decisão

O usuário escolheu preservar e remover:

1. o branch `legacy/fireops` aponta para `f88951f`, último commit com o código completo;
2. o branch ativo remove `src/demo`, `src/gateway`, `src/domain/*`, `src/features/operations`, `src/features/map`, `src/geo` e os testes correspondentes;
3. `ARCHITECTURE.md`, `SECURITY.md`, `.env.example` e PROJECT_MEMORY §9 e §29 registram onde o código está.

A verificação foi feita por grafo de imports a partir de `src/main.tsx` (estático e `import()` dinâmico), além de `grep`. O único resíduo ativo era um `vi.mock` obsoleto em `StudyWorkspace.test.tsx`, também removido.

### Alternativas

- Manter o código (ADR0006): sem custo de migração, mas mantém código morto no caminho de leitura.
- Apagar sem branch: perde o ponto de partida da futura rota `GET /v1/operational-map`.

### Impacto e rollback

Nenhuma tela ativa muda. `@tanstack/react-query` e `msw` ficam sem uso no código ativo, mas continuam no `package.json` porque fazem parte da stack definida (PROJECT_MEMORY §12); removê-los é decisão de stack separada. Rollback: `git checkout legacy/fireops -- src/demo src/gateway ...` ou revert do commit de remoção.

## 2. Máscara de silvicultura para exibição

### Contexto

`public/silviculture/mask.geojson` tinha 15,3 MB (1,75 MB gzip) versionados: 10.140 polígonos em escada de pixel, com coordenadas absolutas em precisão total de float. A máscara é uma amostragem visual de ~72 m, e as distâncias do manifesto já eram calculadas em Python sobre a geometria UTM completa, não sobre esse arquivo.

### Decisão

- O mapa passa a receber `public/silviculture/mask.topojson`: TopoJSON válido pela especificação, com coordenadas quantizadas em grade de 1e-5 grau (erro máximo ≈ 0,56 m) e arcos com codificação delta, um arco por anel. Tem 3,28 MB (−79%) e ~0,46 MB gzip.
- O manifesto ganha `display_geometry` (url, formato, sha256, `derived_from_sha256`, quantização, erro máximo, finalidade) e mantém `geometry_sha256` da máscara completa. O navegador exige `derived_from_sha256 == geometry_sha256`, valida o SHA-256 dos bytes TopoJSON antes de decodificar e recusa topologias malformadas.
- A máscara completa fica preservada localmente, por hash, em `research/data/silviculture/mask-<sha256>.geojson` (fora do Git, como os demais brutos). O original também continua no histórico do Git.
- `--display-from-published` deriva a exibição sem rede e sem novo `as_of`. O `build` completo publica as duas coisas de forma determinística.
- O carregamento continua sob demanda: só ocorre quando um mapa que mostra a camada é montado, depois do mapa e fora dos chunks iniciais.

### Alternativas

- Git LFS para o original: desnecessário, porque o original é reproduzível pelos tiles em cache e preservado localmente por hash.
- PMTiles/vector tiles: exigiriam tippecanoe e a biblioteca `pmtiles`, dependências novas para um único recorte regional.
- `topojson-client`: o decodificador próprio tem ~40 linhas, cobre só o que o gerador emite e é testado nos dois lados.

### Rollback

Reverter o commit restaura `mask.geojson` e o loader anterior. Nenhuma distância, contagem ou hash de fonte muda.

## 3. Snapshots dos coletores fora do Git

### Contexto

`public/live/inpe.json`, `public/live/inpe-30d.json`, `public/live/weather.json`, `public/forecast/live.json` e `public/weather/detections.json` eram regravados a cada coleta e entravam no histórico como ruído. O último também guarda os 85 contextos GFS históricos usados na tela Histórico, que precisam existir num clone limpo.

### Decisão

- Os coletores publicam em `public/runtime/` (ignorado pelo Git): `inpe.json`, `inpe-30d.json`, `weather.json`, `forecast-live.json` e `detection-weather.json`. Os caminhos ficam em `research/foresttwin_study/runtime_paths.py` e `src/app/runtime.ts`.
- `public/weather/detections.json` continua versionado só com o recorte histórico. O worker só o regrava quando esse recorte muda; os pontos do snapshot ao vivo vão para `public/runtime/detection-weather.json`. O navegador une os dois, mantendo o histórico primeiro.
- O navegador distingue snapshot não publicado (404 ou fallback HTML do servidor de desenvolvimento) de falha ou contrato inválido. Não publicado aparece como estado vazio, com o comando do coletor e a frase de que ausência de arquivo não significa ausência de fogo.
- Os últimos snapshots reais viram fixtures em `tests/fixtures/runtime/`. Os testes de unidade e o Playwright (`e2e/test.ts`) servem essas fixtures no lugar de `public/runtime/`. `pnpm runtime:fixtures` copia as fixtures para `public/runtime/` sem sobrescrever, para demonstração local; são dados reais antigos e a interface mostra a idade deles.

### Rollback

Reverter o commit devolve os caminhos antigos; nenhum contrato de snapshot muda.
