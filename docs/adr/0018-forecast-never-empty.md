# ADR 0018 — Previsão nunca vazia: referência de calendário e coleta parada

- Estado: aceito
- Data: 2026-12-16
- Revisa: ADR 0010 (área Previsão) e ADR 0012 (selo de atualização)

## Contexto

A área Previsão mostrava "0 de 5 municípios com estimativa vigente" e "Emissor desatualizado", com o mapa sem cor. A causa foi confirmada antes da mudança: a tela só mostrava previsões cujo horizonte de 72 h ainda estava aberto, e as previsões disponíveis eram de 02/12 (os snapshots de exemplo, `pnpm runtime:fixtures`) porque nenhum coletor rodava nessas pastas. Em 16/12, INPE estava com 13 dias de atraso e meteorologia e previsão com 14. O texto "Emissor desatualizado. Verifique o processo de previsão." não dizia qual fonte parou nem como retomar.

## Decisão

- **Referência de calendário quando não há emissão vigente.** Sem previsão vigente para um município (vencida, nunca publicada ou ilegível), o cartão e o mapa mostram a referência de calendário que o próprio modelo ao vivo publica: a fração de janelas de 72 h com detecção no mês, estimada no treino (`model.json`, `baseline.month_probabilities`, mês UTC como no worker). É a mesma "referência sazonal" que acompanha cada emissão.
  - Ela é igual para os cinco municípios, porque a referência publicada é só por mês. A tela diz isso.
  - O selo é "Referência de calendário · sem clima"; a legenda do mapa troca o título para o mesmo texto.
  - O navegador confere o hash de `model.json` contra `public/forecast/manifest.json`. Sem o arquivo, o número fica "Sem referência" (null), nunca zero.
- **Última emissão em cinza.** Abaixo da referência aparece a última emissão do modelo para o município, com a idade e o fim do horizonte: "emitida há 14 dias, vencida em …". Não é apresentada como previsão.
- **Cartão "Coleta parada"** no lugar de "Emissor desatualizado": diz se a previsão venceu ou nunca foi publicada, lista cada fonte que não está em dia (há quanto tempo e o último erro do agendador, quando houver) e mostra `pnpm collect:now` com botão de copiar. Indica `pnpm collect:schedule` para manter atualizado.
- **`pnpm collect:now`** roda cada coletor do agendador uma vez, em ordem (INPE, previsão, contexto meteorológico, VIIRS, ano corrente, contexto do ano, células), resume o resultado por fonte e grava `public/runtime/collection-status.json`. Uma falha não interrompe as demais; o comando sai com erro se alguma falhar.
- **Ordem da tela:** faixa honesta, cartão de coleta (só quando necessário), mapa com a lista de municípios. "Confiabilidade acompanhada" só aparece quando há previsão avaliada; antes disso, uma linha diz quantas foram emitidas e que nenhuma foi avaliada ainda. A ficha do modelo e a calibração começam recolhidas. O painel deixou de repetir o aviso da faixa ("uso experimental…") e a definição do alvo que já está no subtítulo.
- **Mapa na primeira tela:** em telas largas, a lista de municípios rola dentro do painel lateral em vez de esticar o mapa para além da tela (com cinco cartões, os municípios ficavam abaixo da dobra).

## Consequências

- A Previsão sempre tem um número por município e diz de onde ele vem. A referência de calendário não usa meteorologia nem focos recentes e não é previsão do modelo; o modelo, por sua vez, ainda não supera essa referência no teste de 2025 (faixa no topo).
- Nada muda no modelo, no worker de previsão nem no conteúdo de `forecast-live.json`. Nenhum dado novo é publicado.
- Testes: estados vigente, vencido, sem snapshot e coleta com falha (Vitest e Playwright); `collect:now` com coletor falhando no meio.
