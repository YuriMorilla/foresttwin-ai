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
