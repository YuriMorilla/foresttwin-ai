# ADR 0005 — Previsão contínua e avaliação prospectiva

Aceita por solicitação explícita do usuário em2026-12-01.

## Decisão

Criar um modelo regional novo, com meteorologia GFS da mesma família usada no monitor e detecções recentes do satélite de referência INPE. Estimar ao menos uma detecção orbital futura por município em (as_of,as_of+72h]. Fazer emissões horárias, com as_of real depois de ler as fontes, e preservar entradas, disponibilidade, modelo e probabilidades. Modelo experimental não autoriza alerta, despacho ou alegação de incêndio confirmado.

O experimento anterior INMET e sua reserva espacial permanecem congelados. O novo ajuste regional deve comparar sazonalidade, meteorologia e meteorologia com focos recentes nas mesmas amostras temporais. Dados anuais INPE e arquivos históricos GFS sem publicação individual comprovada permitem análise exploratória com atraso de publicação hipotético de3h, não replay operacional. Essa hipótese e a sensibilidade dos resultados precisam permanecer explícitas. Dados ao vivo usam exclusivamente obtenção real <=as_of. Não usar contagens de todos os satélites quando o modelo foi ajustado com a referência.

## Confiabilidade

Métricas retrospectivas, incerteza, cobertura e erros acompanham o modelo. Treino, padronização, seleção e limiar pertencem apenas às partições anteriores ao teste. A amostra temporal deve excluir horizontes que cruzam fronteiras de partições. O experimento é regional e não reutiliza como evidência a generalização espacial do estudo original.

Avaliar previsões arquivadas somente após72h e margem de recebimento, com cobertura completa. Lacunas geram estado não avaliável, nunca rótulo negativo. Avaliações e correções geram versões preservadas. Resultados prospectivos vazios ou de uma classe mantêm métricas indefinidas nulas. Confiabilidade operacional depende de coleta futura e de validação em campo.

## Arquitetura e reversão

Novos comandos Python de treinamento e execução geram artefatos próprios em public/forecast. Estado persistido local e registros imutáveis. Uma aba própria apresenta probabilidade, horizonte, qualidade, abstenção e comparação com baseline. Desativar a aba e o worker reverte a funcionalidade preservando históricos e estudo anterior. Execução contínua depende do computador/processos ligados.
