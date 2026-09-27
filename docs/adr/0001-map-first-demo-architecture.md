# ADR 0001 — MVP web Map First com gateway demonstrativo

- Data: 2026-09-26
- Estado: aceita para a primeira fatia web
- Autoridade: `PROJECT_MEMORY.md` e a especificação `docs/superpowers/specs/2026-09-26-fireops-map-first-mvp-design.md`

## Contexto

O coordenador de proteção florestal precisa inspecionar ativos e evidências no mapa sem tratar detecções orbitais como incidentes confirmados. O repositório começou sem aplicação executável ou serviço de dados. Precisávamos tornar a jornada demonstrável e manter um limite explícito para a API futura.

## Decisão

Implementar uma SPA responsiva React 19/Vite/TypeScript strict, com MapLibre GL, Material UI, TanStack Query e Zod. `App` consome `FireOpsGateway.getOperationalMap`; `createDemoGateway` serve cenário fictício determinístico e `createHttpGateway` consulta a rota versionada. URL de API ausente ativa o modo demonstração explícito. URL presente exige resposta HTTP válida e não permite fallback silencioso. O mapa domina a experiência; contexto é lateral em desktop e inferior em telas pequenas. Dados operacionais e imagem base têm proveniências separadas.

## Alternativas consideradas

- Dashboard como entrada principal: reduziria a centralidade espacial necessária à jornada do operador.
- UI ligada diretamente ao banco: quebraria o limite de segurança e impediria backend tenant-aware.
- Exigir backend antes do demo: atrasaria a validação da navegação sem acrescentar evidência científica ou de campo.
- Aplicativo desktop nativo: criaria instalação e atualização adicionais antes de requisitos de campo comprovados.

## Impacto, migração e rollback

O gateway e o parser tornam visível a diferença entre fixture e API, mas a UI ainda não contém autenticação, auditoria, ingestão ou isolamento de tenants. O fixture não pode ser promovido como dado real. Para migrar, implementar API que entregue `schema_version: "1.0"` com proveniência e tempos verificáveis, autenticação e autorização server-side, testes negativos de tenant e validação operacional em shadow mode. Só então configurar a URL HTTP em ambiente controlado. Substituir a imagem EOX antes de publicação comercial, salvo licença apropriada. Para rollback da integração, retirar `VITE_FIREOPS_API_URL` de um ambiente demonstrativo e reconstruir a UI; isso volta **explicitamente** ao cenário fictício, nunca a um serviço de produção. Reverter a mudança de código pelo histórico Git se o contrato precisar ser revisto.

Qualquer alteração estrutural ou semântica posterior requer nova ADR, análise de impacto, critérios de migração, rollback, testes e atualização da memória canônica.
