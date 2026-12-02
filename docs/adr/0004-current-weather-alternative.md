# ADR 0004 — Meteorologia alternativa e estado de fontes

Aceita em 2026-12-01 pelo pedido explícito de corrigir meteorologia e clareza do mapa.

O INMET recente retorna HTTP204 sem medições. Manter seu estado independente e acrescentar Open-Meteo com `gfs_global` para cinco pontos de referência das sedes municipais. Os valores são estimativas meteorológicas de modelo NOAA GFS distribuídas pela Open-Meteo, de origem externa. Não são medições de estação, médias municipais nem previsão validada de fogo. Não alimentar silenciosamente o backtest INMET original com essa nova fonte.

Preservar resposta original e SHA-256, URL, unidades, coordenadas solicitadas, tempo de validade, obtenção e consulta. Validar unidades e faixas antes de publicação. Falhas conservam evidência anterior com estado desatualizado, sem renovar a obtenção. O worker continua necessário com navegador fechado.

A interface identifica separadamente INPE, INMET, Open-Meteo e MapBiomas. Silvicultura usa áreas verdes, detecções de calor usam pontos laranja e legenda explícita sobre confirmação pendente. INPE atualizado informa apenas o estado de sua coleta.

Fontes: https://open-meteo.com/en/docs e https://open-meteo.com/en/terms. Atribuição dos dados CC BY4.0. Rever condições de acesso da API antes de implantação comercial. Reversão consiste em desativar model_locations e preservar brutos e estudo congelado. Testar unidades, timestamps, ausência, falhas, retenção de histórico e visualização com dados reais.
