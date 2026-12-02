# Implementação regional autorizada

1. MapBiomas: adquirir recorte real da classe 9, preservar metadados, desenhar camada e distâncias métricas, testar.
2. INMET: adquirir séries históricas oficiais e comparar referência mensal, calendário/geografia e meteorologia, com mesma população. Preservar avaliação original e registrar limitações de disponibilidade.
3. INPE: coletor contínuo de lotes, recuperação, idempotência, status de atualização, agrupamento e diário local.
4. Integração: modos acessíveis no App, visualização de fontes e resultados, comandos de execução.
5. Verificação: testes Python/frontend, lint, tipos, build, navegação no navegador e revisão final.

Decisões: execução no branch codex existente e sem publicação externa; fonte INMET vazia deve permanecer indisponível. Observações e estimativas preservam semântica do PROJECT_MEMORY.
