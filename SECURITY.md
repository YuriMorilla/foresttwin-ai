# Segurança — MVP demonstrativo e pesquisa pública

`PROJECT_MEMORY.md` governa os requisitos futuros de segurança. O MVP atual é uma aplicação web de leitura com dados locais simulados por padrão. Ele não oferece controle de acesso para dados sensíveis e não deve ser usado como implantação operacional.

## Limites implementados

- No modo operacional demonstrativo/HTTP, a UI recebe dados por `FireOpsGateway`; no estudo, por loader JSON próprio. Não contém conexão direta ao banco, credencial privada de mapa nem segredo.
- `VITE_FIREOPS_API_URL` é uma URL pública incorporada ao bundle. Nenhuma variável `VITE_*` deve conter token, senha ou chave privada.
- A resposta HTTP é validada por `parseOperationalMap` antes de ser exibida. Resposta inválida e indisponibilidade mantêm o estado de erro, sem fallback silencioso ao demo.
- A requisição HTTP envia `farm_id` e `period_hours`; não envia `tenant_id` como identidade confiável.
- O cenário local e suas prioridades não executam mutações, persistência de alerta, despacho ou confirmação de campo.

## Controles da pesquisa pública implementada

Estudo MS publica somente observações INPE, geometrias IBGE e avaliação agregada. Não há credenciais, geometrias de clientes, identidade corporativa ou ground truth privado. O browser lê JSON reduzido validado por schemas próprios e exige `build_id` compatível; não recebe ZIP bruto, caminhos locais ou previsões individuais. Erros não acionam demo silencioso. `external` informa origem, não validação de campo.

O catálogo fixa URLs HTTPS em `dataserver-coids.inpe.br` e `geoftp.ibge.gov.br`. A ingestão valida hosts e redirects, tipo e limite de 100 MB por fonte; ZIPs têm até 1000 membros, limite total descomprimido de 2 GB e razão máxima 1000, com rejeição de nomes duplicados, travessia de caminho, caminhos absolutos, links simbólicos e criptografia. Bytes não são executados. Parser/geografia rejeitam esquema, coordenada ou geometria inválida. Hashes SHA-256 verificam rastreabilidade dos arquivos; não são assinatura do provedor.

Brutos e manifesto append-only são preservados em `research/data/raw/`; relatórios completos/versionados em `research/data/builds/`, fora do Git. Locks exclusivos evitam ingestão/publicação concorrente; validação antecede publicação e falha de instalação restaura o bundle anterior. A troca no Windows pode causar breve indisponibilidade e não garante crash recovery. Modelos/scalers são números JSON, sem carregar pickle externo. Dependências são travadas em uv/pnpm e verificadas na CI.

Disponibilidade histórica individual não é inferida da passagem orbital; primeira obtenção completa é o `available_at` conservador do mapa. Nenhum limiar, ranking, detecção ou falha G2 autoriza alerta crítico ou despacho. A [ADR 0002](docs/adr/0002-inpe-ms-research-slice.md) define migração e rollback preservando evidência. Esses controles de pesquisa não fornecem segurança operacional multi-tenant.

## Trabalho obrigatório antes de dados operacionais ou sensíveis

O backend futuro deve autenticar usuários por OIDC/OAuth2, derivar `tenant_id` da identidade autenticada, aplicar RBAC e Row-Level Security com testes negativos entre tenants, validar entradas e autorização em cada operação e manter auditoria append-only. Deve proteger transporte por TLS, segredos fora do cliente e do Git, dados em repouso e operações privilegiadas conforme a política da seção 16 de `PROJECT_MEMORY.md`. Ingestão operacional precisa preservar bruto, ser idempotente e registrar proveniência, tempos e versões. Nenhuma dessas garantias é fornecida por esta UI ou por `createHttpGateway` isoladamente.

Uma implantação real também precisa política de origem/CORS, controles de infraestrutura, resposta a incidentes e gate humano para alertas críticos. Os thresholds demonstrativos não foram validados. Não registre segredos, geometrias de clientes ou dados sensíveis no fixture nem em logs públicos. A licença e a disponibilidade do provedor de imagem base são restrições separadas de segurança; veja `README.md`.

Para reportar uma vulnerabilidade, use um canal privado com os mantenedores, sem incluir credenciais ou dados de cliente em issues públicas.
