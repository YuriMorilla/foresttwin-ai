# ADR0006 — Interface focada e meteorologia da detecção

Status: aceita por instrução do usuário em 2026-12-01; escolhas técnicas delegadas ao agente.

## Contexto e decisão

O usuário pediu retirar FireOps, apresentação e método/resultados do site, pois não usará a demonstração e fará slides separados. A interface ativa passa a Monitor regional e Histórico de detecções; links antigos operations caem no monitor. VITE_FIREOPS_API_URL deixa de selecionar a interface antiga. Artefatos científicos, brutos e código legado de contratos não são apagados.

Selecionar uma detecção mostra contexto meteorológico GFS em suas coordenadas e horário de passagem. O coletor consulta arquivos históricos Open-Meteo/NOAA GFS para passagens antigas e API recente para as recentes; preserva bytes/hash/primeira obtenção e publica snapshot por ID. Watch verifica novos pontos periodicamente. Série de25horas até a hora UTC truncada da passagem; chuva24h exige24acumulados completos. Nulos e fonte indisponível são explícitos.

## Alternativas e impacto

INMET próximo é medição de estação distante e tem lacunas; não representa automaticamente o pixel. Consulta direta do navegador tornaria rastreabilidade/continuidade dependentes de cada cliente. Escolhemos coletor e JSON público, seguindo arquitetura já usada no monitor. Custo: o processo precisa estar ligado e há atraso até enriquecer novos IDs. Sem dado do ID correto, a interface mostra pendência e não substitui pela sede municipal.

As estimates são de grade, não sensor na detecção, confirmação do incêndio ou atribuição causal. Esta mudança não acrescenta features aos modelos, reavalia resultados ou altera target de72h. O original permanece G2 não atingido; previsões contínuas continuam experimentais.

## Verificação e rollback

Testar coordenadas/ID/tempo, janela UTC, unidades, hash/cache imutável, nulos, fontes inválidas, troca de seleção e falha sem bloquear mapa; coleta externa real e revisão visual desktop/celular. Rollback da interface pode restaurar navegação anterior sem remover dados brutos nem bundles. Reativar FireOps exige nova instrução do usuário.
