# ADR 0015 — Camada VIIRS (NASA FIRMS) no Mapa

- Estado: aceito
- Data: 2026-12-15
- Complementa: ADR 0011 (FIRMS registrado como fonte separada, fora do modelo) e ADR 0010 (camadas do Mapa)

## Contexto

O ADR 0011 registrou o VIIRS 375 m do NASA FIRMS como fonte separada, que só funciona com uma MAP_KEY gratuita. O usuário criou a chave e pediu que os focos VIIRS aparecessem no Mapa. A API de área do FIRMS entrega no máximo 5 dias por pedido (a resposta para 6 ou mais é `Invalid day range. Expects [1..5].`); o código aceitava até 10 e foi corrigido.

## Decisão

- Nova camada **VIIRS (NASA)** no Mapa, ligada por padrão nos períodos recentes (24 h, 7 dias, 30 dias) e desligada, com explicação, nos anos: a NASA entrega só os últimos 5 dias. Em 30 dias a barra avisa que o VIIRS cobre só os últimos 5.
- Coleta local: `pnpm collect:viirs`, ou o job `viirs` do agendador a cada 30 minutos (minuto 9). Baixa os dois satélites (Suomi NPP e NOAA-20, produtos NRT) na caixa dos cinco municípios com margem de 0,05°, guarda só os pontos dentro dos polígonos da malha publicada e grava `public/runtime/firms-viirs.json` (`foresttwin.firms-viirs.v1`, fora do Git, ADR 0008), com o SHA-256 da resposta de cada satélite, a hora de obtenção e o hash do conteúdo.
- Cada satélite é uma fonte própria (`firms-viirs-snpp-375m`, `firms-viirs-noaa20-375m`), e cada ponto é **detecção orbital não confirmada**. Os pontos nunca entram na série de referência do INPE e **não são entrada de modelo** (`model_input: false`).
- No mapa, o VIIRS é um anel vazado na cor de observação, para não se confundir com o ponto cheio do INPE; a legenda diz a fonte e a contagem, e o balão diz satélite, hora da passagem, confiança, FRP e "Detecção orbital não confirmada; fonte separada do INPE".
- Sem chave, ou se a NASA falhar, a fonte fica `unavailable` com o motivo, nenhum ponto é inventado e a barra diz o que falta.
- A chave vem só da variável de ambiente `FIRMS_MAP_KEY`. O arquivo publicado escreve a URL com `<MAP_KEY>` no lugar da chave, e o frontend rejeita um arquivo em que esse trecho seja outra coisa. Erros de rede são relatados sem a URL.

## Consequências

- Duas fontes orbitais aparecem juntas no mesmo mapa com símbolos diferentes; a contagem de "detecções" das telas continua sendo só a do INPE.
- Correção visual junto: o balão do mapa ficava com fundo branco e texto claro no modo escuro (a folha de estilo do MapLibre carregava depois da nossa). Agora segue o tema.

## Resultado em 2026-12-15

Janela de 11 a 15/12: Suomi NPP com 0 linhas na área, NOAA-20 com 2; 1 foco dentro dos cinco municípios (Três Lagoas, 14/12 04:50 UTC, confiança nominal).
