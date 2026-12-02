# Experimento meteorológico regional

O comando `uv run --project research --locked python -m foresttwin_study.weather`
obtém os arquivos anuais oficiais, preserva cópias identificadas por SHA-256 em
`research/data/raw/weather/` e publica `public/weather/experiment.json`.
O estudo original em `public/study/` permanece uma referência histórica versionada.

## Desenho

As três alternativas são prevalência mensal com suavização de Laplace, regressão
logística com calendário/geografia e a mesma família de modelo acrescida de chuva
acumulada nas 168 horas anteriores, umidade mínima e vento máximo nas 24 horas
anteriores. Os cálculos excluem a hora do corte e todas as posteriores. Uma variável
agregada exige pelo menos 80% das horas válidas. A soma de chuva é a soma observada,
podendo subestimar o acumulado se houver horas faltantes. O começo de cada ano
tem lacunas de aquecimento, explicitamente reportadas na cobertura.

O município usa a estação MS mais próxima de seu centroide entre as estações
presentes no arquivo de 2021, até 150 km. A seleção da estação fica fixa antes do
ano de teste, sem procurar retrospectivamente a estação que melhor prevê o alvo.
Distâncias geodésicas WGS84 são calculadas por PyProj. Indicadores de ausência e
imputação pela mediana ajustada somente no treino permitem comparar exatamente
os mesmos 108.962 município-dias. O relatório inclui também a comparação nos dias
com as três variáveis meteorológicas observadas, usando os mesmos modelos já
ajustados, como diagnóstico de cobertura.

Treino 2021–2022 e seleção 2023 excluem os cinco municípios regionais. Em 2025,
os demais 74 municípios formam o teste temporal e a região forma o teste espacial.
2024 fica fora. O hiperparâmetro C é selecionado pelo Brier de validação, entre
0,01, 0,1, 1 e 10. A padronização e a imputação usam apenas o treino. Limiares
experimentais maximizam F1 em 2023. O orçamento diagnóstico é uma verificação
por dia dentro de cada população de teste, distinto do top-5 estadual original.

AP e Brier são comparados na mesma população. Intervalos descritivos pareados
usam 200 reamostragens de blocos temporais de 14 dias, com modelos já ajustados.
O relatório expõe matrizes de confusão, precisão, recall, erros por mês/município,
cobertura de cada estação e sequências de janelas positivas sobrepostas. Essas
sequências são episódios estatísticos de labels, sem confirmação de incidentes.

## Interpretação e protocolo prospectivo

2025 já havia sido inspecionado no estudo anterior. A nova análise é exploratória
retrospectiva. Os arquivos anuais INMET não demonstram quando cada leitura ficou
publicamente disponível. Excluir observações posteriores ao corte evita usar
meteorologia futura, mas não prova disponibilidade operacional histórica. O
resultado não satisfaz validação operacional nem substitui G2 do estudo original.

`public/weather/protocol.json` fixa a comparação prospectiva de 2027-01-01 até
2028-01-01. Somente dados realmente obtidos até cada corte poderão entrar nas
previsões arquivadas. A avaliação independente depende desse período futuro e da
captura contínua. Acompanhamento prospectivo exige preservar probabilidades,
versões, entradas e disponibilidade em cada corte. O protocolo publicado ainda
não constitui uma campanha prospectiva executada.

Fontes oficiais usadas são os [arquivos INMET](https://portal.inmet.gov.br/dadoshistoricos),
os [arquivos anuais INPE](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/)
e a [malha municipal IBGE 2019](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/).

## Resultado real da execução

O painel reproduziu 108.962 linhas e as métricas do modelo calendário original.
No teste espacial regional foram avaliados os mesmos 1.810 município-dias,
com 117 janelas positivas.

| Alternativa | AP regional | Brier regional | TP / FP no limiar de validação |
| --- | ---: | ---: | --- |
| Frequência mensal | 0,078808649 | 0,062908409 | 61 / 984 |
| Calendário e geografia | 0,064886784 | 0,063081989 | 1 / 52 |
| Calendário, geografia e meteorologia | 0,076921110 | 0,065925559 | 36 / 367 |

Meteorologia elevou AP e recall em relação ao calendário, mas aumentou Brier.
A melhora conjunta definida por AP maior e Brier menor não foi atingida.
A referência mensal continua superior nas duas métricas regionais. No teste
temporal, meteorologia teve AP 0,194511690 e Brier 0,069516825, também sem melhora
conjunta frente ao calendário, AP 0,189831624 e Brier 0,069472457.

Somente 798 dos 1.810 dias regionais tinham as três variáveis meteorológicas
observadas. A estação fixa de Brasilândia e a de Selvíria não forneceram valores
válidos em 2025. As respectivas variáveis foram imputadas pelo procedimento de
treino e a ausência foi explicitamente sinalizada ao modelo. Água Clara teve
332/362 dias completos, Inocência 190/362 e Três Lagoas 276/362. O relatório
publicado preserva os resultados também no subconjunto completo, os intervalos
pareados e a matriz de confusão de todas as alternativas.
