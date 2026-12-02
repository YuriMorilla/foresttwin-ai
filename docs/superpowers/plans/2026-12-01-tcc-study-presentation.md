# Estudo MS para apresentação de TCC

Pedido do usuário autoriza curadoria visual e funcional da aba Estudo MS.

1. Separar exploração geográfica da leitura científica em espaço amplo, com modo apresentação e impressão.
2. Mostrar distribuição mensal real, filtros por município/data, exportação CSV e detalhes de observação com auditoria recolhida.
3. Reunir três experimentos em relatório validado: calendário/geografia com reserva espacial, meteorologia INMET exploratória diária, GFS+focos recente regional horário. Expor unidades, fontes, hipóteses e conclusões distintas, sem comparar métricas entre populações diferentes.
4. Preservar auditoria original, nulos, versões e resultados desfavoráveis em detalhes acessíveis. Não alterar artefatos/modelos.
5. Testar contratos, filtros/exportação, navegação de relatório, apresentação/impressão e layout desktop/celular.

Execução concluída: exploração e relatório separados, três experimentos com contratos próprios, síntese TXT, impressão A4 de todos os experimentos, auditoria original recolhida. Artefatos/modelos científicos preservados.

Verificação: 128 testes Vitest, 21 jornadas Playwright, lint, TypeScript e build aprovados. Após ajuste final de precisão numérica e impressão, os 128 testes e as duas jornadas de apresentação/falha de extensão passaram novamente. PDF A4 de sete páginas renderizado e inspecionado; desktop e celular verificados. Revisão independente não encontrou problemas importantes de ciência/contrato. Servidor de acesso local em http://127.0.0.1:5173/?view=study respondeu HTTP 200.
