# ADR 0013 — Valor exposto e ações sob orçamento

- Estado: aceita (exploratória)
- Data: 2026-12-15
- Revisa: PROJECT_MEMORY §15 (FireExposure separado do alvo), §19 (claims), §20 (Expected Loss fora do MVP) e invariante 18
- Complementa: ADR 0011 (risco por célula), ADR 0012 (relatório)

## Contexto

O Bloco D da fase 2 pediu valor por célula, exposição em R$, escolha de ações de prevenção sob orçamento e cenários. O PROJECT_MEMORY dizia que nenhum ranking experimental autoriza ação operacional (invariante 18), que o produto não afirma redução de perdas (§19) e que Expected Loss não entra como contabilidade exata (§20). Perguntado, o usuário decidiu seguir o pedido **como escrito**, com esta ADR revisando essas seções.

## Decisão

**Valor e exposição (estimativa/hipótese).**
- Valor da célula = hectares de plantio (fração MapBiomas 2025 × 100 ha) × volume em pé por hectare × preço da madeira.
  - Preço: **R$ 107,69/m³**, IBGE PEVS 2024, tabela 291 (madeira em tora de eucalipto para papel e celulose, Mato Grosso do Sul; valor ÷ quantidade). É valor da produção declarado, não preço de mercado em pé.
  - Volume: **120 m³/ha**, hipótese sem fonte (estoque médio de idades misturadas); deve ser trocado pelo inventário da empresa.
- Chance anual por célula, do teste 2025 do modelo por célula: 1 − ∏(1 − p_d)^(1/3), porque cada detecção cai em cerca de três janelas de 72 h sobrepostas. Também com a referência de calendário, para comparar.
- Exposição = chance anual × valor × fração perdida por detecção. A fração padrão é **100%, limite superior** (não há dado de dano). Por ser fator comum, não muda as ações escolhidas.
- Chance ausente = exposição ausente, nunca zero.

**Ações e efetividade (hipóteses citadas).**
| Ação | Efetividade | Custo (exemplo) | Referência |
|---|---|---|---|
| Aceiro | 17% da exposição da célula | R$ 6.000/célula/ano | Oliveira et al. 2016, IJWF 25:619–632, doi:10.1071/WF15146 — simulação no Algarve, "até 17%" de área queimada; não é eucalipto no Cerrado |
| Ronda | 10% | R$ 1.500/célula/temporada | Prestemon et al. 2010, Forest Science 56:181–192, doi:10.1093/forestscience/56.2.181 — efeito negativo significativo de prevenção sobre ignições humanas, sem percentual para rondas; 10% é hipótese |
| Torre | 10% nas células a até 15 km | R$ 300.000/torre | Nenhum estudo verificado mede redução de área queimada por torre; hipótese |

As referências foram conferidas nos metadados da Crossref (autores, revista, DOI e resumo). Custos não têm fonte.

**Alocação.**
- Programa inteiro 0-1 (PuLP 3.3 + CBC): maximizar a exposição evitada com custo ≤ orçamento. Cada célula recebe no máximo um efeito. A torre cobre as células cujo centro está dentro do raio, medido em metros na grade UTM 22S. Há um local candidato de torre por bloco de 10 × 10 km (a célula com mais plantio).
- Cenários: orçamento base de R$ 1,5 milhão × {0,6; 0,8; 1,0; 1,2}, com a chance do modelo e com a do calendário.
- A regra gulosa (melhor redução por real primeiro) é guardada para comparação. É ela que o navegador usa quando o usuário edita premissas; a solução ótima exige rodar `pnpm decision:plan`.
- Saída `public/decision/plan.json`, validada com Zod no frontend (tamanhos, orçamento, índices).

**Revisões no PROJECT_MEMORY.**
- §15: a exposição em R$ deixa de ser só score determinístico. Ela combina a chance do modelo por célula (alvo de detecção orbital) com valor; continua separada do alvo preditivo.
- §19: o produto pode mostrar "redução esperada sob estas hipóteses" em R$. Não pode afirmar que reduz perdas em percentual comprovado; todo número de valor ou efetividade leva o selo "estimativa/hipótese".
- §20: Expected Loss entra como estimativa explicitamente aproximada, não como contabilidade.
- Invariante 18: a ordem das ações pode ser mostrada como apoio à decisão, mas não autoriza alerta, despacho ou ação operacional sem confirmação humana e protocolo da empresa.

## Resultado publicado

- Valor estimado em pé: R$ 10,06 bilhões em 12.028 células; exposição anual de R$ 63,8 milhões com a chance do modelo e R$ 107,5 milhões com a do calendário (limite superior, perda de 100%). 2.557 células sem chance de 2025 ficam sem exposição.
- Calibração: a soma das chances anuais espera 76,4 (modelo) ou 128,8 (calendário) células com detecção em 2025; foram 39. A exposição está inflada nessa proporção.
- Em todos os cenários a solução ótima escolhe **só torres** (3 a 6), porque, com as hipóteses de raio de 15 km e R$ 300 mil, uma torre cobre centenas de células. No orçamento base: redução esperada de R$ 1,81 milhão/ano (2,8% da exposição) com o modelo e R$ 3,06 milhões com o calendário, por R$ 1,5 milhão. A regra gulosa empatou com o ótimo em todos os cenários.
- Com efetividade da torre de 2%, o recálculo passa a escolher rondas: a escolha depende das hipóteses, não de evidência.

## Consequências

- O resultado depende quase todo das hipóteses: a área Decisão mostra cada uma com tipo, fonte e campo editável.
- Como o modelo por célula não supera o calendário, as duas chances aparecem lado a lado.
- Nenhuma validação de campo sustenta efetividades ou perdas.
