# ADR 0003 — Monitor regional, silvicultura e experimento meteorológico

Data: 2026-11-29. Aceita para execução pelo usuário na conversa.

## Decisão

Acrescentar uma camada regional pública de silvicultura MapBiomas e distância métrica aos centros de pixels do estudo. Publicar ano, resolução, proveniência e limites da classificação. A classificação não identifica empresa ou espécie.

Coletar lotes oficiais INPE de dez minutos em processo Python independente do navegador, preservar bytes/hashes e primeira obtenção, deduplicar e recuperar lacunas com limites explícitos. O frontend lê um snapshot público e destaca desatualização e cobertura incompleta. Revisão local é um diário do navegador, sem identidade autenticada ou confirmação de campo implícita.

Consumir INMET real com estado de indisponibilidade explícito. Arquivos anuais sustentam análise retrospectiva com meteorologia observada anterior ao corte, sem presumir sua disponibilidade histórica de publicação. Preservar o bundle 2025 original. Comparar três modelos na mesma população, manter erros e resultados negativos visíveis. Definir protocolo prospectivo antes de obter novos desfechos; 2025 já foi examinado e é exploratório.

## Alternativas e impacto

Servidor público autenticado com notificações externas exige infraestrutura e destinatários; esta entrega local usa worker e arquivos versionados. Consultar fonte diretamente no browser impediria coleta com navegador fechado e rastreabilidade consistente. Dados privados e ações de brigada continuam dependentes de parceiro e controle de acesso.

## Migração e rollback

Modos novos têm contratos próprios; dados simulados e estudo congelado continuam acessíveis. Desativar os modos novos e parar workers reverte o uso, preservando arquivos originais, manifestos e auditoria. Nenhum resultado experimental autoriza despacho. Testes verificam contratos, relógios, falhas, idempotência e cálculos espaciais/temporais.
