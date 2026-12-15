# ADR0009 — Sistema de design, modo escuro e layout com mapa em destaque

Status: aceita por instrução do usuário em 2026-12-14 (Bloco 4 do pedido de modelo, engenharia e redesign); escolhas visuais delegadas ao agente.

## Contexto

Antes desta mudança havia cerca de 270 cores hexadecimais diferentes espalhadas em oito arquivos CSS, raios de 4 a 12 px, cerca de 100 declarações de texto entre 8 e 11 px, fundo verde-escuro com cartões claros e um `polish.css` que sobrescrevia regras de outros arquivos. O MUI usava cores próprias em `theme.ts`, desconectadas do CSS. Monitor e Previsão só eram alcançáveis por URL. Os avisos de limitação apareciam como parágrafos de texto pequeno.

## Decisão

1. **Tokens.** `src/app/tokens.css` é o único arquivo com cores literais (29): neutros 0–900 cinza-esverdeados, marca (verde) e destaque (âmbar) em 100/500/700, sucesso/atenção/perigo/informação, escala sequencial de risco em 5 níveis, cores de proveniência (observação, estimativa de modelo, simulado). Também define espaçamento em base 4 px, raios 6/10/999 px, duas sombras, Inter com algarismos tabulares, escala tipográfica 12–32 px (mínimo 12 px) e tempos de movimento de 150/200 ms. Componentes usam aliases semânticos (`--surface`, `--text`, `--border`, `--primary`…), nunca as escalas brutas.
2. **MUI espelhado.** `theme.ts` usa `cssVariables: { nativeColor: true }` e aponta a paleta para as mesmas variáveis CSS, então MUI e CSS próprio mudam juntos.
3. **Modo escuro.** Segue `prefers-color-scheme`; o cabeçalho alterna entre claro, escuro e sistema, salvo em `localStorage` dentro de `try/catch`. Um script em `index.html` aplica `data-theme` antes da primeira pintura. As camadas do MapLibre leem os tokens em tempo de execução e são repintadas na troca de tema.
4. **Layout.** Um único cabeçalho fixo com as quatro áreas (Histórico, Monitor, Previsão, Laboratório) e o estado das fontes publicadas (cor, forma e texto). Mapa como área principal, painel de detalhes recolhível à direita e, abaixo de 768 px, folha inferior; filtros em barra compacta, atrás de um botão "Filtros" no celular. Avisos de limitação viram uma faixa com ícone e link "Saiba mais", **com o mesmo texto de antes**.
5. **Componentes.** Botões, tooltips, skeletons, toasts (exportação de CSV) e ícones vêm do MUI; o único conjunto de ícones é `@mui/icons-material`, em 16/20 px. Estados de carregamento usam skeleton; estados vazios têm ilustração e ação.
6. **Gráficos.** Uma paleta categórica (`--chart-1..4`), eixo e grade discretos e rótulo direto quando há até três séries.
7. **Proveniência visível.** Um selo distingue "Observação orbital" (Histórico), "Estimativa de modelo" (Previsão) e "Dados simulados" (Laboratório), com forma além da cor.

## Dependências novas

- `@mui/icons-material` 9.4.0, mesma versão do `@mui/material`; não é biblioteca de UI concorrente.
- `@fontsource-variable/inter`: fonte auto-hospedada, sem requisição a terceiros.

## O que não muda

Textos que distinguem detecção orbital de incêndio, avisos de limitação, dados exibidos e semântica OBSERVATION ≠ FEATURE ≠ PREDICTION ≠ DECISION. Nenhum dado simulado entra nas telas de dados reais. Monitor e Previsão já eram áreas ativas (ADR0006, PROJECT_MEMORY §29); só passaram a ter link no cabeçalho.

## Verificação

- Contraste medido no navegador para 20 pares texto/fundo em cada tema: menor razão 4,65:1 (`--text-subtle` sobre `--app-bg`, claro).
- `e2e/visual.spec.ts` compara capturas das quatro áreas em 1440×900 e 390×844, claro e escuro (16 referências). As referências são renderizadas no Windows, porque fontes e WebGL rasterizam diferente em cada sistema; a CI roda `pnpm test:e2e` (sem a tag `@visual`) e a comparação visual roda localmente com `pnpm test:visual`.
- Um teste unitário garante que todo ícone importado esteja pré-empacotado no servidor de desenvolvimento, para que a primeira navegação não recarregue a página.

## Alternativas

- `lucide-react`: conjunto de ícones mais leve, mas seria uma segunda fonte visual ao lado do MUI.
- Tema escuro por classe sem `prefers-color-scheme`: ignora a preferência do sistema.
- Capturas de referência também em Linux: exigiriam gerar e manter um segundo conjunto em contêiner; ficam como passo futuro.

## Rollback

Reverter os commits do branch `claude/modern-design`. Os tokens não alteram dados nem artefatos.
