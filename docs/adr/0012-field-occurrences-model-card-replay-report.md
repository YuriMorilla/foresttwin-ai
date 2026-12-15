# ADR 0012 — Ocorrências de campo, ficha do modelo, reprodução, coleta agendada e relatório

- Estado: aceita (exploratória)
- Data: 2026-12-15
- Complementa: ADR 0005 (previsão municipal), ADR 0008 (snapshots fora do Git), ADR 0010 (três áreas), ADR 0011 (risco por célula)

## Contexto

O Bloco C da fase 2 pediu credibilidade e uso real: um registro de ocorrências reais, a ficha do modelo com incerteza, a reprodução de eventos passados, atualização agendada com aviso de falha e um relatório em PDF. O usuário escolheu coleta **só local** (sem GitHub Action), porque a ADR 0008 tirou os snapshots do Git e o app roda no computador dele.

## Decisão

**Registro de ocorrências de campo (área Decisão).**
- Campos: data, latitude, longitude, município, causa, área (ha), fonte, observação e o ID opcional da detecção INPE. Coordenadas fora de MS são recusadas; área ausente fica `null`, nunca zero.
- Guardado no `localStorage` do navegador (`foresttwin:occurrence:v1:`), exportável e importável em CSV (aceita `,` ou `;` e vírgula decimal; células começando com `=`, `+`, `-`, `@` recebem apóstrofo contra injeção de fórmula; até 5000 linhas e 2 MB).
- Cada ocorrência mostra a detecção orbital mais próxima (até 2 km e ±24 h do dia local) quando há dado orbital para a data; senão diz "sem dado orbital para a data".
- Selo próprio "Relato de campo". **As ocorrências servem só para validação: não entram no treino de nenhum modelo.** Usá-las como rótulo exige ADR nova.
- Casos do diário local marcados "Ocorrência relatada" podem ser trazidos como rascunho (causa desconhecida, área não informada).

**Ficha do modelo (área Previsão).**
- Finalidade, dados, períodos, desempenho no teste 2025 com a diferença para calendário e IC 95%, limites e "onde falha" (municípios e meses com recall abaixo de 25% no teste), lidos de `public/forecast/evaluation.json`.
- Diagrama de calibração por split (treino, validação, teste) em escala comum, com intervalo de Wilson 95% na taxa observada por faixa; faixas com menos de 30 horas não são desenhadas. Tabela com prevalência e ECE por split.
- Cada probabilidade da Previsão mostra a taxa observada em 2025 na faixa correspondente, com IC. O texto avisa que o intervalo real é mais largo, porque as janelas de 72 h se sobrepõem.

**Reprodução de 2025 (área Decisão, risco por célula).**
- O treino grava `public/cells/replay-2025.json`: para cada dia do teste com emissão, as 15 células de maior chance, o rank de cada célula com detecção pelo modelo e pelo calendário, e as detecções da janela (emissão, emissão + 72 h].
- O usuário escolhe a data e vê o mapa da véspera ao lado do observado. Métricas do teste e `dataset_sha256` não mudam.
- 2025 é o ano de teste já examinado: a reprodução ilustra, não reavalia.

**Coleta agendada local.**
- `foresttwin_study.schedule` roda os coletores em horários fixos de Campo Grande: INPE, meteorologia/previsão e contexto das detecções a cada 10 min (minutos 0, 3 e 6), células às 00:20.
- Cada execução grava `public/runtime/collection-status.json` atomicamente: última tentativa, último sucesso, última falha, duração e uma mensagem curta sem query string nem nada parecido com chave.
- Uma falha nunca apaga snapshots: os coletores só trocam o arquivo quando ele está completo.
- O cabeçalho mostra "há X min" por fonte e "coleta falhou" (com hora e mensagem) quando a última tentativa falhou depois do último sucesso; a área Decisão avisa se a emissão por célula falhou.
- `scripts/register-collection-tasks.ps1` registra as tarefas no Agendador do Windows, mas só se o usuário rodar o script.

**Relatório em PDF.**
- `?view=report&area=<código|all>&from=&to=` (até 366 dias) monta uma página A4: detecções orbitais do período (com as fontes de cobertura), resumo da reprodução por célula quando o período está em 2025, ocorrências de campo e "valor exposto e ações: ainda não disponível" até o Bloco D.
- A limitação do modelo vem escrita no próprio documento. O PDF é gerado pelo navegador ("Salvar como PDF"); não há serviço de PDF nem envio de dados.

## Consequências

- O app ganha validação de campo sem misturar relatos ao treino; enquanto houver poucos relatos, nada se conclui sobre acurácia.
- A incerteza mostrada é honesta, mas aproximada (janelas sobrepostas).
- Sem computador ligado não há coleta; o selo mostra a idade real dos dados.
- O relatório não substitui laudo e não autoriza ação operacional.
