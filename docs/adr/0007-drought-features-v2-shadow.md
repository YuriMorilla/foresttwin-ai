# ADR 0007 — Variáveis de seca na previsão de 72 h (v2, em sombra)

Status: aceita em 2026-12-14. Por decisão do usuário, a v2 roda em sombra e a v1 continua primária. Substitui, para esta questão, o rascunho não versionado `docs/superpowers/specs/2026-12-02-forecast-v2-design.md`.

## Contexto

No teste exploratório de 2025, a v1 (`gfs-reference-72h-v1`: calendário, município, temperatura/umidade/vento GFS em `t` e focos recentes) não superou o modelo só de calendário + município. As diferenças de AP e Brier tinham intervalo de 95% incluindo zero. A hipótese era que faltava informação de seca acumulada.

## Decisão

- Novo conjunto de features em `research/foresttwin_study/drought.py`, usado pelo treino e pelo worker ao vivo (há teste de igualdade):
  - chuva acumulada em 24 h, 72 h, 7 dias e 30 dias (`log1p`);
  - dias consecutivos sem chuva (dia com menos de 1 mm, teto de 30 dias);
  - Índice de Monte Alegre com a regra de chuva de Soares (1972): mantém 100%, 70%, 40% ou 20% da soma, ou zera acima de 12,9 mm, com soma iniciada 30 dias antes (`log1p`);
  - máximo de VPD em 24 h (campo do provedor ou Tetens);
  - mínima de umidade e máxima de temperatura em 24 h.
- Sem vazamento: só entram horas GFS cujo intervalo terminou antes de `t`. O "dia" vai até as 13 h locais (17 UTC). Hora ausente na janela torna a feature desconhecida, e a linha sai do caso completo; ao vivo, a v2 se abstém. Nunca chuva zero inventada.
- `forecast_v2.py` mantém alvo, unidade, splits, rótulos e contagem recente da v1. Também:
  - compara `calendar`, `drought`, `weather` e `full` nas mesmas linhas de caso completo;
  - usa grade de C `[1e-4 … 10]` com registro de borda;
  - inclui HistGradientBoosting só como comparação;
  - reporta orçamento top-k (k = 1, 2), avaliação município × dia e prevalência/ECE por split.
- O modelo exportado é o conjunto `full`, logístico em JSON e sem pickle, fixado antes do treino, como na v1. Ele é publicado em `public/forecast/v2/`. O bundle imutável fica em `research/data/builds/forecast/<sha>/`. Os artefatos da v1 (`public/forecast/*.json`, `builds/forecast/9e0127…`) não mudam, e `forecast_training.py` fica congelado porque seu hash está no modelo v1.
- Critério fixado antes do treino: um conjunto supera o calendário só se o IC 95% da diferença de Brier ficar todo abaixo de zero **e** o de AP todo acima de zero.
- Ao vivo, `forecast_shadow.py` roda após cada ciclo da v1 (`pnpm monitor:forecast`, `--no-shadow` desliga). Tem coorte SQLite própria (`research/data/live/forecast-v2-shadow.sqlite3`), histórico GFS próprio (`api.open-meteo.com`, `past_days=35`, no máximo uma busca por hora) e JSON próprio (`public/runtime/forecast-v2-shadow.json`). Uma falha na v2 nunca altera a v1.

## Resultado (2025, já examinado antes; 43.305 município-horas, 2.812 positivas)

| Conjunto | AP | Brier | Δ AP vs calendário (IC 95%) | Δ Brier vs calendário (IC 95%) | Veredito |
|---|---|---|---|---|---|
| mensal (referência) | 0,1491 | 0,0638 | — | — | — |
| calendário + município | 0,1922 | 0,0589 | — | — | referência |
| + seca | 0,1816 | 0,0590 | −0,0810 a +0,0193 | −0,0011 a +0,0011 | não se distingue |
| + clima atual | 0,2025 | 0,0589 | −0,0454 a +0,0555 | −0,0007 a +0,0007 | não se distingue |
| completo | 0,1876 | 0,0588 | −0,0813 a +0,0432 | −0,0017 a +0,0014 | não se distingue |
| HistGradientBoosting (comparação) | 0,1247 | 0,0688 | vs completo: −0,1006 a −0,0012 | vs completo: +0,0051 a +0,0157 | pior |

**Conclusão: nenhum conjunto supera calendário + município.** As variáveis de seca não acrescentaram informação demonstrável a este alvo. O C vencedor foi 1e-3 em todos os conjuntos, fora da borda da grade.

A prevalência muda entre os splits: 8,82% no treino, 11,44% na validação e 6,49% no teste. O ECE da regressão de calendário foi 0,021, 0,015 e 0,039, respectivamente. No orçamento top-1 por dia, o calendário teve 13,3% de precisão e 0,87 falso positivo por dia no teste. Na avaliação município × dia (1.800 dias de teste), o calendário teve AP 0,194 e Brier 0,059.

## Consequências

A v1 segue primária; a v2 acumula uma coorte prospectiva em sombra para comparação futura, sem trocar o modelo exibido. Nenhum ajuste foi feito olhando o teste. O resultado negativo é publicado no JSON, na interface (cartão "Modelo v2 com variáveis de seca") e no README. Promover a v2 exigiria evidência prospectiva e uma nova ADR.

## Rollback

Remover a chamada de sombra em `forecast_live.main` (ou rodar com `--no-shadow`) e apagar `public/forecast/v2/`. A v1 não depende de nada da v2.
