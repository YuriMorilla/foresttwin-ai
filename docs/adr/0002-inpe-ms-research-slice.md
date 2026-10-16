# ADR 0002 — Fatia de pesquisa municipal INPE/MS

Data: 2026-10-16. Estado: aceita; formaliza o desenho aprovado em 2026-10-15.

Autoridade: `PROJECT_MEMORY.md`, seções 21, 22 e 24. Desenho: [estudo aprovado](../superpowers/specs/2026-10-15-inpe-ms-tcc-study-design.md). Evidência, dicionário e reprodução: [INPE_MS_STUDY.md](../research/INPE_MS_STUDY.md).

## Contexto e decisão

O MVP de fazendas e talhões é demonstrativo. Sem geometrias de parceiros e incidentes de campo, sobrepor focos reais a seus talhões fictícios sugeriria um vínculo inexistente. A pergunta de TCC usa municípios de MS: calendário e geografia estática melhoram a estimativa de futura detecção orbital frente à prevalência sazonal?

Adotamos um pacote Python 3.13 separado em `research/`, ambiente uv com lockfile, ingestão imutável das fontes oficiais INPE/IBGE, avaliação retrospectiva e publicação de JSON reduzido. A entrada explícita **Estudo MS** carrega um contrato próprio validado por Zod. O mapa regional usa malha IBGE 2023 e focos INPE 2025; as features e os labels municipais do experimento usam a malha 2019, publicada antes de 2021. A região reservada é a união dos vizinhos que tocam Três Lagoas em qualquer malha, mais Três Lagoas.

O target aprovado do estudo é `label_fire_detection_72h=1` para ao menos uma detecção elegível no município em `(t,t+72h]`, com `t` diário UTC. Ele é distinto do target inicial de produto de `t+1h` a `t+72h`, ainda planejado para unidades/buffers versionados. Nenhum desses targets confirma incêndio. Treino 2021–2022 e seleção 2023 excluem a região; teste 2025 separa os outros 74 municípios dos cinco reservados. 2024 é auditado, mas excluído do painel e do ajuste.

`data_pas` informa passagem orbital. A disponibilidade individual histórica não é conhecida; `available_at` e `ingested_at` das observações web são a primeira obtenção completa do arquivo, e o snapshot não representa replay operacional. Somente calendário e geografia estática disponível antes de 2021 entram como features. Distâncias/áreas usam projeção métrica; focos se associam à geometria original, preservando divergências e regra de borda determinística.

## Alternativas consideradas

1. Sobrepor focos reais ao demo: rejeitada pela associação enganosa a ativos fictícios.
2. Integrar talhões de parceiros: adiada até obter geometrias autorizadas e ground truth.
3. Criar API operacional, banco e tenancy agora: adiada; JSON público de leitura resolve a pesquisa sem antecipar as garantias do produto.

## Impacto e resultado observado

A stack de pesquisa acrescenta GeoPandas/Shapely/PyProj e scikit-learn, além de pandas/NumPy resolvidos pelo lockfile. Isso não implementa a API FastAPI, tenancy, autenticação ou ingestão operacional. O demo e `OperationalMap` mantêm semântica própria. Brutos, manifestos append-only e relatórios completos permanecem fora do Git; somente bundle regional e métricas agregadas são publicados. Coeficientes são JSON, sem pickle executável.

Na avaliação publicada, AP/Brier temporal do modelo são 0.189831624/0.069472457 contra 0.105509121/0.070665861 do baseline; no teste espacial são 0.064886784/0.063081989 contra 0.078808649/0.062908409. O modelo piora no recorte espacial; **G2 não atingido**. Limiar e ranking são experimentais, sem alerta ou despacho. Não há validação de campo, benefício operacional, área queimada, dano ou precisão por talhão demonstrados.

## Critérios de migração e verificação

Novas fontes/features exigem prova de disponibilidade em `as_of`, nova versão de dataset/modelo, auditoria de partições e avaliação previamente definida; o teste 2025 já foi examinado e não pode voltar a ser teste intocado após mudanças orientadas por seu resultado. Uma evolução operacional exige parceiros, ground truth, política aprovada, gates de segurança e shadow mode. Não promover o modelo atual ao produto com base apenas na melhora temporal.

A CI executa testes científicos com `research/uv.lock` verificado por `uv sync --locked`, além dos gates frontend com pnpm congelado. Os testes usam fixtures pequenas, sem baixar a internet. O comando de reprodução oficial, hashes, testes de navegador e limites estatísticos estão documentados no estudo; mudanças de contrato precisam manter falhas explícitas e rejeição de pares com `build_id` diferente.

## Rollback

Reverter a composição da entrada Estudo MS e seus componentes/artefatos públicos, preservando o MVP demonstrativo. Manter brutos, manifesto de obtenção e versões completas dos builds para auditoria; rollback da UI não deve apagar evidência. Para retornar a um bundle anterior, restaurar juntos os três arquivos da mesma versão preservada e verificar hashes e `build_id`. Se a construção falhar, o bundle publicado anterior é preservado; a troca de diretório no Windows pode ter breve indisponibilidade e não promete recuperação automática de queda de energia.
