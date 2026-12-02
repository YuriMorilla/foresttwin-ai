# Detecções com contexto meteorológico

Pedido atual: retirar FireOps da navegação e retirar apresentação/método/resultados da interface, pois os slides serão feitos separadamente. Enriquecer seleção de ponto orbital com meteorologia da passagem.

Decisões de implementação delegadas ao agente pelo usuário: manter duas áreas, Monitor regional e Histórico de detecções; preservar brutos/modelos/relatórios científicos no disco. O recorte histórico continua 2025. A meteorologia é contexto descritivo, não feature nova ou prova de incêndio.

Abordagens consideradas: estação INMET próxima fornece medição distante e tem lacunas; consulta direta da API pelo navegador depende de rede e dificulta preservar brutos; enriquecimento Python com GFS em coordenadas dos pontos preserva brutos e disponibiliza snapshot validado. Implementar a última, escolhida pelo agente. GFS histórico para pontos antigos e API GFS recente para passagens recentes. Consultar horário UTC arredondado para baixo, sem interpolar instante orbital, com série de 25 horas até esse horário. Precipitação horária representa a hora anterior; chuva 24h exige as últimas 24 leituras completas. Valores ausentes permanecem null.

Fonte externa e estimativa de modelo em grade; mostrar coordenadas pedidas e retornadas, fonte, primeira obtenção, hash e validade. Não apresentar como leitura de estação no pixel. Snapshot histórico previamente coletado; coletor em modo watch enriquece novos registros do monitor periodicamente, com estado explícito enquanto pendente. Eventos antigos e modelo preditivo não são alterados.

Aceitação: clicar ponto abre temperatura/umidade/vento/direção/chuva, evolução anterior e descrição numérica, ou falha explícita; nunca dados de outro ponto. CSV meteorológico para download. Sem FireOps/apresentação/método/resultados no menu. Testes de associação, tempos, ausências, unidade e UI desktop/celular; executar coleta real.
