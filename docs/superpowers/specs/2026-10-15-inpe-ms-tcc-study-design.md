# Estudo regional FireOps com dados reais do INPE — desenho

Data: 2026-10-15

Estado: especificação aprovada pelo usuário em 2026-10-15

Autoridade: `PROJECT_MEMORY.md` > ADR aceita > `SECURITY.md` e `ARCHITECTURE.md` > este documento.

## Intenção e pergunta científica

O usuário estuda Ciência de Dados e quer transformar o MVP visual em um estudo de TCC com dados reais, priorizando o INPE. O caso de interesse é Três Lagoas, Mato Grosso do Sul, e a região florestal circundante. O trabalho deve produzir dados rastreáveis, um mapa regional e uma avaliação quantitativa reproduzível, sem atribuir observações a talhões ou empresas sem geometrias fornecidas por elas.

Pergunta: **informações sazonais e geográficas conhecidas antes da observação melhoram, em relação a um baseline sazonal, a estimativa de haver ao menos uma detecção orbital do satélite de referência do INPE em um município de MS nas próximas 72 horas?** A variável alvo é `label_fire_detection_72h`, definida para um município e um instante de corte diário UTC. Vale 1 quando há ao menos uma detecção elegível no intervalo aberto em `t` e fechado em `t+72h`. Ela não representa incêndio confirmado, área queimada, dano a plantio ou incidente em campo.

O estudo é retrospectivo. Não mede benefício operacional, não valida a localização exata do fogo dentro de um pixel e não estabelece precisão para talhões de eucalipto. As empresas citadas pelo usuário motivam o recorte geográfico; o estudo não utilizará dados corporativos nem atribuirá ocorrências a elas.

## Alternativas e escolha

1. **Escolhida: página regional e pipeline de pesquisa separados do demo.** Usar dados INPE, geometrias municipais IBGE, manifesto de fontes e avaliação científica. Preserva a semântica do contrato de fazendas e talhões existente e permite testar generalização temporal e espacial.
2. Sobrepor focos reais aos talhões fictícios. Mudança menor, mas sugere vínculo espacial e operacional inexistente; rejeitada.
3. Usar talhões reais de parceiros. Seria a unidade de produto desejada, mas as geometrias, permissões e incidentes confirmados não foram fornecidos; adiada.

## Fontes e proveniência

- **INPE Programa Queimadas, focos anuais do satélite de referência, Brasil 2021–2025.** Baixar os ZIPs `focos_br_ref_<ano>.zip` da [pasta oficial](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/). O CSV de 2025 foi inspecionado e contém `id_bdq,foco_id,lat,lon,data_pas,pais,estado,municipio,bioma`. O pipeline deve validar o esquema de cada ano, em vez de supor que todos são iguais. `data_pas` é o horário da passagem, não o de publicação do registro. O [INPE explica a escolha do satélite de referência](https://terrabrasilis.dpi.inpe.br/queimadas/portal/pages/secao_informacoes/faq/) para comparações temporais. Cada registro permanece uma **detecção orbital não confirmada**.
- **IBGE, malha municipal de MS 2023.** Baixar `MS_Municipios_2023.zip` da [pasta oficial](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2023/UFs/MS/). A publicação indicada pelo servidor é 2024-12-15, anterior à janela de teste de 2025. A geometria é base geográfica de estudo, não polígono de talhão. Versão, CRS, data de publicação, hash e transformações devem constar no manifesto.
- **IBGE, malha municipal de MS 2019.** Baixar `ms_municipios.zip` da [pasta oficial](https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/). A publicação indicada pelo servidor é 2020-05-20, anterior a todos os instantes de treino. Essa versão fixa as unidades e fornece as variáveis geográficas do experimento. A malha 2023 é usada só para a visualização de 2025; diferenças de fronteira são auditadas.
- A [documentação técnica do INPE](https://dataserver-coids.inpe.br/queimadas/queimadas/focos/documentos/Curadoria-Governanca-Dados-FocosFogoAtivo.pdf) descreve a coordenada como centro de pixel, que pode não coincidir com a localização do fogo. A interface apresentará esse aviso junto da fonte.

O pipeline salva cópias brutas imutáveis fora do Git, seus SHA-256, URLs, instante de download, metadados HTTP disponíveis, licença/atribuição e esquema observado. Repetir a ingestão do mesmo conteúdo não duplica eventos; novo conteúdo gera uma versão, sem substituir silenciosamente a anterior. Um artefato reduzido para visualização pode ser versionado no Git se seu tamanho e termos de uso permitirem, com manifesto que aponte para o bruto. Não são necessários tokens nem credenciais privadas para essas fontes públicas.

## Recorte espacial e temporal

Os municípios de MS são a população de modelagem. A região reservada é a união de Três Lagoas com os municípios de MS que compartilham fronteira ou vértice com ela em qualquer uma das duas versões IBGE, registrada nominalmente no manifesto. A seleção se faz por código IBGE e predicado geométrico documentado; não por nome textual do CSV. Focos são associados a município por ponto dentro da malha 2019 para o experimento e da malha 2023 para o mapa de 2025; divergências entre versões e entre o município informado pelo INPE e o cruzamento espacial ficam em tabela de qualidade, sem correção silenciosa. Casos de borda seguem regra determinística documentada. Coordenadas inválidas são rejeitadas e contabilizadas.

Anos 2021–2022 compõem treino, 2023 serve à escolha de hiperparâmetros e política de decisão experimental, 2024 fica fora do treino e da validação, e 2025 é teste temporal intocado. Essa escolha evita usar o arquivo anual de 2024, disponibilizado em 2025, para produzir estimativas referentes ao início de 2025. A disponibilidade exata por linha dos arquivos históricos não é publicada. Por isso, `available_at` de registros visualizados é o instante conservador de obtenção do arquivo; o histórico não é apresentado como replay operacional em tempo real. O experimento utiliza como preditores apenas calendário, coordenadas/área da malha IBGE 2019 e outros atributos estáticos comprovadamente disponíveis antes de 2021. Detecções históricas entram como **labels** em suas janelas próprias; não entram como features de instantes cuja disponibilidade não pode ser provada. Todo artefato de previsão registra `as_of`, horizonte, versões de fonte, modelo, limiar, qualidade e motivos.

Há dois testes complementares: (1) teste temporal em 2025 nos municípios de MS não reservados espacialmente; (2) teste espacial e temporal em 2025 para Três Lagoas e vizinhos, totalmente excluídos de treino e ajuste. O relatório separa esses resultados e apresenta prevalência e tamanho amostral. Se o alvo for raro demais para uma métrica estável na região, o relatório registra a limitação e não inventa desempenho.

## Pipeline científico

1. Baixar e verificar os arquivos originais; gerar manifesto com hash, URL e tempo de obtenção.
2. Validar esquema e codificação de cada CSV (sem presumir UTF-8), normalizar `data_pas` para UTC, filtrar MS, deduplicar por identificador de foco com regra estável e produzir tabela Silver de observações.
3. Ler a malha do IBGE, validar geometrias e CRS, transformar para WGS84 para exibição e usar CRS projetado adequado ao cálculo de área/distância. Guardar versão da geometria e relações espaciais.
4. Construir unidade `município × dia UTC`, alvo de detecção nas 72 horas seguintes e features disponíveis. Excluir instantes cujas 72 horas atravessam o fim de um arquivo anual sem cobertura de labels da partição. Registrar definição, exclusões e contagens por município/ano.
5. Comparar baseline de prevalência sazonal ajustado apenas com treino com um classificador simples e auditável, inicialmente regressão logística regularizada. A busca de parâmetros usa somente treino/validação; nenhuma escolha usa 2025.
6. Avaliar no teste temporal e no recorte espacial reservado: PR-AUC, Brier score, calibração, precisão/recall no orçamento pré-definido de alertas e matriz de confusão do limiar escolhido. Incluir intervalos de incerteza por reamostragem em blocos de município ou tempo quando houver suporte amostral. Reportar também uma análise de erro por mês e município, sem reivindicar causalidade.
7. Gerar relatório reproduzível com comando único, versões de dependências, seeds, manifesto de entradas, métricas e limitações. Falha de download, mudança de esquema, falta de classes no teste ou geometria inválida deve interromper a etapa pertinente com diagnóstico legível.

O baseline e o classificador são **Prediction**. A escolha de um limiar experimental não constitui DecisionPriority operacional, alerta ou ação. Desempenho do classificador acima do baseline só será afirmado após cálculo efetivo; nenhuma nota de TCC ou acurácia é prometida.

## Integração web

Criar uma entrada explícita **Estudo MS** na aplicação. Ela carrega um snapshot estático gerado pelo pipeline e validado por um contrato próprio, sem acesso do browser a arquivos brutos, banco ou segredos. A página mostra municípios da região, detecções orbitais do INPE em 2025, filtros de período, contagens, horários e proveniência. Dados históricos são rotulados como históricos; `as_of` da visualização é o instante de obtenção da fonte, e a página expõe a data da passagem de cada foco. O mapa mantém seleção contextual e layout responsivo. Uma seção de método apresenta pergunta, baseline, partições e métricas calculadas. Resultados só aparecem quando o artefato de avaliação real e validado existir.

O demo atual permanece explicitamente fictício. A página regional não usa o contrato `OperationalMap` de fazendas/talhões, nem herda `FireDanger` ou prioridades demonstrativas. A distinção visual entre `simulated` e `external` continua clara. Nenhuma detecção real vira confirmação de campo.

## Segurança, documentação e reversão

Só dados públicos entram no artefato de pesquisa. O frontend permanece de leitura e não expõe credenciais. A ingestão limita URLs aos domínios oficiais fixados e valida tamanho, tipo e conteúdo dos ZIPs. Arquivos brutos não são executados. A implementação requer uma ADR da nova fatia de pesquisa e atualização de `PROJECT_MEMORY.md`, `ARCHITECTURE.md`, `SECURITY.md` e do modelo de domínio, conforme seção 21 da memória canônica. Uma falha da página regional não aciona fallback silencioso ao demo.

Reversão: remover a entrada Estudo MS e seus artefatos gerados, mantendo o MVP anterior funcional. Brutos e manifestos de pesquisa devem continuar acessíveis para auditoria mesmo após reversão da UI. Reprocessamentos geram novas versões; nunca apagam versões antigas como efeito colateral.

## Critérios de aceite

- Um comando documentado reproduz a ingestão, o snapshot web e a avaliação a partir das fontes oficiais, com hashes e contagens determinísticos.
- O snapshot contém observações reais INPE, geometria real IBGE e nenhuma fazenda ou talhão inventado. A UI identifica fonte, período, disponibilidade e o caráter não confirmado dos focos.
- O pipeline detecta duplicatas, esquema alterado, geometria inválida e divergência municipal; registra contagens e não mistura dados de versões de fonte.
- O conjunto de teste de 2025 e os municípios da região não entram no ajuste do modelo, limiar ou baseline; verificações automatizadas detectam vazamento de partição.
- A avaliação imprime métricas reais e prevalência, inclusive quando o classificador não supera o baseline, e não produz claims sobre incêndios confirmados ou perdas evitadas.
- `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, testes do pipeline científico e testes de navegação da página regional passam.
