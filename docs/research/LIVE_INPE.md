# Monitor regional INPE

O coletor acompanha os CSVs oficiais de dez minutos em `https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/`. Executar a partir da raiz do repositório.

```powershell
uv run --project research --locked python -m foresttwin_study.live --watch
```

Sem `--watch`, executa uma coleta e termina. `--batches 144` cobre 24 horas de lotes de publicação. O padrão também é 144. Cada passagem consulta lotes desconhecidos, falhas anteriores e a última hora para obter revisões recentes. Lacunas anteriores a 24 horas permanecem registradas no banco, mas ficam fora da cobertura atual. A malha original IBGE 2023, com hash fixado, determina a associação espacial aos cinco municípios. Atribuição usa `covers` e ordem por código em bordas.

O processo precisa permanecer ativo para acompanhar novas publicações. O navegador consulta o JSON publicado a cada minuto e sinaliza execução com mais de 20 minutos como desatualizada. Consultar novamente pelo navegador relê o arquivo publicado. O período descreve lotes de publicação, cujas detecções podem ter passagem anterior. Uma coleta completa com zero detecções regionais descreve os lotes obtidos e a cobertura orbital.

Brutos, tentativas e versões ficam no SQLite `research/data/raw/inpe-live.sqlite3`. Triggers impedem atualização e remoção dessas tabelas. Um lease SQLite separado serializa processos durante coleta e publicação, com liberação automática em encerramento inesperado. O JSON público é substituído atomicamente. Falhas de lote aparecem como lacunas. A primeira obtenção de cada versão é preservada em reprocessamentos. A identidade de observação combina satélite, passagem e coordenadas. A disponibilidade exibida é a mais antiga entre as versões presentes no recorte de lotes publicado.

A lista organiza observações por município para consulta. Cada registro tem linha do tempo com passagem, obtenção e revisões locais. As revisões são relatos com identidade informada pelo operador, guardados no `localStorage` deste navegador e exportáveis em JSON. Dados apagados pelo navegador deixam de estar disponíveis ali. A exportação permite guardar uma cópia. O fluxo requer autenticação, armazenamento de auditoria no servidor e protocolo aprovado antes de uso operacional compartilhado.

Em 2026-11-30 às 00:55 UTC, uma execução real recuperou 144/144 lotes com zero detecções nos cinco municípios. Esse é um registro da execução e pode ficar desatualizado. Consulte `as_of` no JSON e mantenha o coletor ativo.

```powershell
uv run --project research --locked pytest research/tests/test_live.py -q
pnpm exec vitest run tests/features/live/LiveMonitor.test.tsx
```
