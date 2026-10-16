# ForestTwin FireOps — demo e Estudo MS

Aplicação web Map First para explorar talhões, condições de perigo e detecções orbitais **não confirmadas** no contexto de uma fazenda fictícia. É uma demonstração de apoio à decisão, sem evidência de campo ou validação científica. Nenhuma prioridade demonstrativa cria um alerta ou autoriza despacho.

## Executar localmente

Requer Node.js LTS e pnpm (o desenvolvimento foi verificado com Node 24 e pnpm 11). A partir da raiz do repositório:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Abra o endereço exibido pelo Vite. Sem `VITE_FIREOPS_API_URL`, a aplicação inicia explicitamente em **Modo demonstração**. O cenário em `src/demo/scenario.ts` tem `as_of=2026-09-26T12:00:00Z`, uma fazenda fictícia, seis talhões, três detecções orbitais não confirmadas, uma estação meteorológica fictícia e histórico demonstrativo. Todos os registros locais usam `data_origin=simulated`. O controle de período filtra observações do cenário fixo; ele não torna os dados atuais. Selecionar “Sem dados · demonstração” mostra o estado vazio.

No mapa, pesquise pelo nome ou ID de um talhão, selecione pela lista ou pelo polígono, ligue ou desligue talhões, detecções e sensores, e alterne as detecções entre pontos e heatmap. O painel contextual mostra FireDanger, prioridade demonstrativa, origem, qualidade, tempos, `reason_codes` e a necessidade de validação humana. Em telas pequenas, o contexto aparece como painel inferior e o mapa permanece visível.

## Estudo MS com dados reais

Abra a entrada **Estudo MS** no seletor da aplicação. Ela mostra 85 detecções orbitais históricas INPE de 2025 em cinco municípios IBGE da região de Três Lagoas, com filtro de datas UTC, seleção, hashes, fonte e distinção entre passagem e obtenção. Os pontos são centros de pixels e permanecem **não confirmados**. A região é municipal, sem atribuição a talhões ou empresas. O estudo usa JSON público próprio; erros de carregamento/contrato/versão aparecem como indisponibilidade.

O pacote `research/` implementa estudo retrospectivo do alvo municipal `(t,t+72h]`. Treina em 2021–2022, seleciona em 2023, audita/exclui 2024 e testa 2025 com a região totalmente reservada do ajuste. O modelo supera o baseline temporal, mas tem AP/Brier espacial 0.064886784/0.063081989 contra 0.078808649/0.062908409 do baseline: **G2 não atingido**. Não há validação operacional ou de campo. Limiares/top-5 são experimentais e não criam alertas.

Para reproduzir ingestão oficial, auditorias, painel, avaliação e bundle, instale uv e execute da raiz (Python 3.13 é gerenciado por uv):

```sh
uv sync --project research --locked --python 3.13
uv run --project research pytest research/tests -q
uv run --project research python -m foresttwin_study build --repo-root .
```

O build requer internet para sete ZIPs oficiais. Brutos imutáveis e relatórios completos ficam em `research/data/raw/` e `research/data/builds/`, fora do Git; o bundle reduzido está em `public/study/`. Fonte igual reutiliza primeira obtenção, mantendo reconstruções determinísticas com mesmo ambiente/manifesto. Veja [método, dicionário, hashes e limites](docs/research/INPE_MS_STUDY.md) e [ADR 0002](docs/adr/0002-inpe-ms-research-slice.md). Para apenas abrir o bundle já versionado, basta executar o frontend.

## Modo HTTP

Copie `.env.example` para `.env.local` e defina uma URL base **pública**:

```dotenv
VITE_FIREOPS_API_URL=http://localhost:8000
```

Reinicie o Vite. A UI chamará `GET /v1/operational-map?farm_id=<id>&period_hours=<n>` usando `FireOpsGateway.getOperationalMap({ farmId, periodHours })`. O ID de fazenda é editável nesse modo; o período inicial é 24 horas. A resposta deve obedecer à versão `schema_version: "1.0"` de `src/domain/operationalMap.ts` e é validada por Zod. `tenant_id` não é enviado pela UI. Erro HTTP, de rede, JSON malformado ou contrato inválido é mostrado ao operador, com opção de tentar novamente; **não há retorno silencioso ao cenário simulado**. O backend necessário para atender a rota ainda não existe neste repositório. Uma API em outra origem também precisará permitir a origem do frontend via CORS.

As variáveis `VITE_*` entram no bundle do navegador. Não coloque segredos nelas. O código também aceita `VITE_FIREOPS_SATELLITE_TILE_URL`, `VITE_FIREOPS_SATELLITE_ATTRIBUTION` e `VITE_FIREOPS_SATELLITE_DATE_LABEL` juntas para substituir a imagem base; se faltar alguma, usa a configuração demonstrativa completa. A imagem base é separada dos dados operacionais.

## Imagem base e licença

A configuração padrão usa tiles EOxCloudless/Sentinel-2 do **mosaico de 2020**. A data do mosaico e a atribuição são exibidas no mapa; essa imagem não é observação atual. Se os tiles falharem, a aplicação mostra o aviso e usa uma base cartográfica simplificada, preservando talhões e observações.

Segundo a [licença oficial EOxCloudless para WM(T)S](https://cloudless.eox.at/license-non-commercial), a camada de 2020 é oferecida para uso **não comercial** sob CC BY-NC-SA 4.0, com atribuição. Antes de publicar uma versão comercial, obtenha licença apropriada da EOX ou substitua os tiles por um provedor autorizado; verifique também as exigências de atribuição e disponibilidade do serviço. O fato de os dados Copernicus de origem serem abertos não licencia automaticamente a renderização nem o serviço de tiles da EOX para uso comercial.

## Verificação

```sh
pnpm test
pnpm lint
pnpm typecheck
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test
```

Os testes de navegador usam Chromium e interceptam os tiles externos. O CI executa instalação pnpm com lockfile congelado e os quatro primeiros gates, além da instalação `uv sync --project research --locked --python 3.13` e testes científicos com o uv lockfile. Os testes CI usam fixtures; o build oficial completo e Playwright são gates locais documentados. A inspeção manual do mapa deve complementar testes automatizados quando a aparência for alterada.

## Estado e fontes de verdade

Esta fatia **não** inclui backend, autenticação, autorização, RLS, isolamento de tenants, ingestão operacional, banco, modelos validados para operação, confirmação de incidentes, ações operacionais, alertas persistidos, validação em campo ou prontidão para produção. O HTTP gateway é um limite de integração, não uma integração disponível. Um foco orbital não é incêndio confirmado, área queimada ou dano.

Leia `PROJECT_MEMORY.md` antes de mudar semântica ou arquitetura. A ordem de autoridade está na seção 24 e os invariantes na seção 22. Consulte também `ARCHITECTURE.md`, `SECURITY.md`, `docs/domain/DOMAIN_MODEL.md`, `docs/adr/0001-map-first-demo-architecture.md`, `docs/adr/0002-inpe-ms-research-slice.md` e `docs/research/INPE_MS_STUDY.md`.
