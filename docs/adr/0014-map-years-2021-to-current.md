# ADR 0014 — Anos 2021 a 2026 no Mapa

- Estado: aceito
- Data: 2026-12-15
- Revisa: ADR 0010 (seletor de período do Mapa) e ADR 0002 (o mapa histórico mostrava só 2025)

## Contexto

O Mapa mostrava como histórico só as 85 detecções de 2025, o ano de teste. O usuário pediu os outros anos e o ano corrente atualizado. O INPE publica o arquivo anual do satélite de referência só depois que o ano termina; o ano corrente existe em arquivos mensais e diários com todos os satélites.

## Decisão

- O seletor do Mapa passa a ter os períodos recentes (24 h, 7 dias, 30 dias) e uma lista **Ano**: 2026 (até hoje), 2025, 2024, 2023, 2022 e 2021.
- **2021 a 2024** vêm do arquivo anual de referência (`anual/Brasil_sat_ref/focos_br_ref_<ano>.zip`), recortados nos cinco municípios com a malha IBGE 2023, pelo mesmo método do recorte de 2025. Ficam versionados em `public/study/years/ms-<ano>.json` (`foresttwin.study-year.v1`), com o SHA-256 e a hora de obtenção do arquivo.
- **2026** vem dos arquivos mensais `mensal/Brasil/focos_mensal_br_<AAAAMM>.csv` e, depois do último dia coberto pelo mensal, dos diários `diario/Brasil/focos_diario_br_<AAAAMMDD>.csv`, filtrados ao satélite de referência **AQUA_M-T** em MS. Sai em `public/runtime/inpe-2026.json` (fora do Git, ADR 0008), com o estado `partial_provisional`: o INPE pode revisar esses arquivos até publicar o anual. A coleta é local e diária às 06:40 (horário de Campo Grande), pelo job `year` do agendador, ou `pnpm collect:year`. Um mês fica guardado em cache só quando foi obtido 45 dias depois de terminar; antes disso é baixado de novo.
- Cada ano mostra seu papel no protocolo: 2021–2022 treino, 2023 validação, 2024 auditado e excluído do treino e da avaliação, 2025 teste, 2026 fora do protocolo. **Nenhum desses arquivos é entrada de modelo** (`model_input: false`); o protocolo de treino e teste não muda, e usar 2026 para avaliar exige ADR nova.
- O contexto meteorológico e de silvicultura por detecção continua só para 2025.

## Verificação

- Aplicado a 2025, o mesmo método reproduz exatamente as 85 detecções publicadas, com o mesmo hash de arquivo.
- Os arquivos anuais de 2021–2023 baixados têm o mesmo SHA-256 dos usados no treino.
- Os mensais de agosto e setembro de 2025, filtrados a AQUA_M-T em MS, dão os mesmos 20 e 5 focos do arquivo anual de 2025.

## Resultado em 2026-12-15

| Ano | Detecções nos cinco municípios | Papel |
|---|---|---|
| 2021 | 154 | treino |
| 2022 | 97 | treino |
| 2023 | 112 | validação |
| 2024 | 369 | auditado e excluído |
| 2025 | 85 | teste |
| 2026 (até 15/12) | 39 | fora do protocolo, parcial |

## Consequências

- O seletor de período tem uma lista de anos em vez de um botão "2025"; os testes de ponta a ponta usam a lista.
- Quando 2027 começar, 2026 continua vindo dos mensais até o INPE publicar o anual; trocar a fonte para o anual e incluir 2027 é uma mudança pequena em `routes.ts`, `CURRENT_YEAR` e no coletor.
- Detecção orbital continua não sendo incêndio confirmado, em todos os anos.
