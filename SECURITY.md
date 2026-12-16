# Segurança — MVP demonstrativo e pesquisa pública

## Extensão regional de novembro de 2026

ADR0003 acrescenta armazenamento local de lotes públicos e tentativas INPE em SQLite, snapshots atômicos e diário de revisão no localStorage do navegador. Identidade é autodeclarada. O diário não constitui autenticação, auditoria corporativa nem confirmação independente de campo. A exportação é uma ação explícita do usuário. Nenhum envio externo é configurado.

Arquivos INMET são limitados por tamanho, número de membros e expansão antes do consumo; brutos/hash são preservados. Publicação histórica das leituras permanece desconhecida na análise exploratória. Máscara MapBiomas tem hashes de geometria, configuração e snapshot de referência, verificados no frontend. Workers e UI expõem falhas e desatualização. Implantação pública e ingestão de dados privados continuam dependentes dos controles operacionais descritos abaixo.

`PROJECT_MEMORY.md` governa os requisitos futuros de segurança. A interface ativa é uma aplicação web de leitura de fontes públicas regionais. A demonstração FireOps foi retirada conforme ADR0006 e seu código saiu do branch ativo conforme ADR0008 (preservado em `legacy/fireops`). Não oferece controle de acesso para dados sensíveis e não deve ser usada como implantação operacional.

Meteorologia por detecção usa coletor Python HTTPS restrito aos dois hosts Open-Meteo autorizados, sem redirects, com limites de tempo/tamanho e validação de coordenadas de grade (até40km por geodesia), unidades e janela UTC. Preserva brutos/hash/primeira obtenção e tentativas/versões locais. O navegador valida novamente contrato, proveniência e identidade antes da exibição; não acessa SQLite diretamente. Dados meteorológicos continuam model_estimate, nunca medições no pixel ou confirmação do incêndio. Respostas antigas/nulas/inválidas não são substituídas por clima de outro ponto.

Os coletores (`weather_recent`, `point_weather`, `forecast_training` e os arquivos anuais de `weather`) usam um único transporte portável, `research/foresttwin_study/http.py`, da biblioteca padrão e sem subprocessos `curl`/PowerShell. Ele aceita só HTTPS, exige host em lista permitida (e caminho, quando informado), recusa usuário, senha, porta explícita e fragmento antes de conectar, recusa qualquer redirect sem segui-lo, aplica o limite de tamanho durante o streaming (e pelo `Content-Length`), separa timeout de conexão e prazo total e repete apenas status transitórios ou falhas de rede, com número limitado de tentativas e espera exponencial. O mesmo código roda em Linux e Windows na CI.

O estudo por célula de plantio (ADR 0011) usa o mesmo transporte, com uma lista de hosts por fonte: `archive-api.open-meteo.com` (chuva ERA5), `prd.plataforma.mapbiomas.org` e `earthengine.googleapis.com` (tiles de classe; a cor de cada tile é conferida), `earth-search.aws.element84.com` (STAC), `overpass-api.de` (OSM) e `firms.modaps.eosdis.nasa.gov` (FIRMS). Os COGs Sentinel-2 são lidos pelo GDAL somente depois de conferir esquema HTTPS, ausência de porta/usuário e o host `sentinel-cogs.s3.us-west-2.amazonaws.com`. A chave do FIRMS vem só da variável de ambiente `FIRMS_MAP_KEY`; ela não é gravada em cache, log, erro ou artefato (erros de rede são relatados sem a URL), e sem ela a fonte fica indisponível. A camada VIIRS do Mapa (ADR 0015) publica a URL com `<MAP_KEY>` no lugar da chave, e o frontend rejeita um arquivo em que esse trecho seja outra coisa.

## Limites implementados

- A UI lê somente JSON estático público validado por schemas Zod próprios. Não contém conexão direta ao banco, credencial privada de mapa nem segredo, e não usa variáveis `VITE_*`. Se uma variável `VITE_*` for introduzida no futuro, ela é pública no bundle e nunca deve conter token, senha ou chave privada.
- Erros HTTP, de contrato ou de versão mantêm o estado de erro explícito, sem fallback silencioso a dados simulados.
- O Laboratório usa somente dados locais `data_origin=simulated`, separados das telas de dados reais.
- Ocorrências de campo ficam só no `localStorage` do navegador; a importação CSV limita tamanho (2 MB, 5000 linhas), valida cada linha com Zod e a exportação neutraliza fórmulas de planilha. O relatório em PDF é gerado pelo próprio navegador, sem envio de dados.
- `public/decision/plan.json` é validado com Zod (tamanhos da grade, custo dentro do orçamento, índices de célula); premissas editadas ficam só na memória da página e são exportadas como arquivo local, sem envio.
- O agendador local grava em `collection-status.json` só a última linha de erro de cada coletor, sem query strings nem valores de `key`, `token`, `secret` ou `password`.
- O código legado do FireOps (gateway HTTP, cenário e contrato `OperationalMap`) foi removido do branch ativo pela ADR0008 e está preservado no branch `legacy/fireops`.

## Controles da pesquisa pública implementada

Estudo MS publica somente observações INPE, geometrias IBGE e avaliação agregada. Não há credenciais, geometrias de clientes, identidade corporativa ou ground truth privado. O browser lê JSON reduzido validado por schemas próprios e exige `build_id` compatível; não recebe ZIP bruto, caminhos locais ou previsões individuais. Erros não acionam demo silencioso. `external` informa origem, não validação de campo.

O catálogo fixa URLs HTTPS em `dataserver-coids.inpe.br` e `geoftp.ibge.gov.br`. A ingestão valida hosts e redirects, tipo e limite de 100 MB por fonte; ZIPs têm até 1000 membros, limite total descomprimido de 2 GB e razão máxima 1000, com rejeição de nomes duplicados, travessia de caminho, caminhos absolutos, links simbólicos e criptografia. Bytes não são executados. Parser/geografia rejeitam esquema, coordenada ou geometria inválida. Hashes SHA-256 verificam rastreabilidade dos arquivos; não são assinatura do provedor.

Brutos e manifesto append-only são preservados em `research/data/raw/`; relatórios completos/versionados em `research/data/builds/`, fora do Git. Locks exclusivos evitam ingestão/publicação concorrente; validação antecede publicação e falha de instalação restaura o bundle anterior. A troca no Windows pode causar breve indisponibilidade e não garante crash recovery. Modelos/scalers são números JSON, sem carregar pickle externo. Dependências são travadas em uv/pnpm e verificadas na CI.

Disponibilidade histórica individual não é inferida da passagem orbital; primeira obtenção completa é o `available_at` conservador do mapa. Nenhum limiar, ranking, detecção ou falha G2 autoriza alerta crítico ou despacho. A [ADR 0002](docs/adr/0002-inpe-ms-research-slice.md) define migração e rollback preservando evidência. Esses controles de pesquisa não fornecem segurança operacional multi-tenant.

## Trabalho obrigatório antes de dados operacionais ou sensíveis

O backend futuro deve autenticar usuários por OIDC/OAuth2, derivar `tenant_id` da identidade autenticada, aplicar RBAC e Row-Level Security com testes negativos entre tenants, validar entradas e autorização em cada operação e manter auditoria append-only. Deve proteger transporte por TLS, segredos fora do cliente e do Git, dados em repouso e operações privilegiadas conforme a política da seção 16 de `PROJECT_MEMORY.md`. Ingestão operacional precisa preservar bruto, ser idempotente e registrar proveniência, tempos e versões. Nenhuma dessas garantias é fornecida por esta UI.

Uma implantação real também precisa política de origem/CORS, controles de infraestrutura, resposta a incidentes e gate humano para alertas críticos. Os thresholds demonstrativos não foram validados. Não registre segredos, geometrias de clientes ou dados sensíveis no fixture nem em logs públicos. A licença e a disponibilidade do provedor de imagem base são restrições separadas de segurança; veja `README.md`.

Para reportar uma vulnerabilidade, use um canal privado com os mantenedores, sem incluir credenciais ou dados de cliente em issues públicas.
