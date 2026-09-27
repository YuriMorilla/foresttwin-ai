# Segurança — limites desta demonstração

`PROJECT_MEMORY.md` governa os requisitos futuros de segurança. O MVP atual é uma aplicação web de leitura com dados locais simulados por padrão. Ele não oferece controle de acesso para dados sensíveis e não deve ser usado como implantação operacional.

## Limites implementados

- A UI recebe dados apenas por `FireOpsGateway`; não contém conexão direta ao banco, credencial privada de mapa nem segredo.
- `VITE_FIREOPS_API_URL` é uma URL pública incorporada ao bundle. Nenhuma variável `VITE_*` deve conter token, senha ou chave privada.
- A resposta HTTP é validada por `parseOperationalMap` antes de ser exibida. Resposta inválida e indisponibilidade mantêm o estado de erro, sem fallback silencioso ao demo.
- A requisição HTTP envia `farm_id` e `period_hours`; não envia `tenant_id` como identidade confiável.
- O cenário local e suas prioridades não executam mutações, persistência de alerta, despacho ou confirmação de campo.

## Trabalho obrigatório antes de dados reais

O backend futuro deve autenticar usuários por OIDC/OAuth2, derivar `tenant_id` da identidade autenticada, aplicar RBAC e Row-Level Security com testes negativos entre tenants, validar entradas e autorização em cada operação e manter auditoria append-only. Deve proteger transporte por TLS, segredos fora do cliente e do Git, dados em repouso e operações privilegiadas conforme a política da seção 16 de `PROJECT_MEMORY.md`. Ingestão real precisa preservar bruto, ser idempotente e registrar proveniência, tempos e versões. Nenhuma dessas garantias é fornecida por esta UI ou por `createHttpGateway` isoladamente.

Uma implantação real também precisa política de origem/CORS, controles de infraestrutura, resposta a incidentes e gate humano para alertas críticos. Os thresholds demonstrativos não foram validados. Não registre segredos, geometrias de clientes ou dados sensíveis no fixture nem em logs públicos. A licença e a disponibilidade do provedor de imagem base são restrições separadas de segurança; veja `README.md`.

Para reportar uma vulnerabilidade, use um canal privado com os mantenedores, sem incluir credenciais ou dados de cliente em issues públicas.
