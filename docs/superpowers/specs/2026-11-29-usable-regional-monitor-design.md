# Polimento de experiência regional

Autorizado pelo usuário para decisões de visual e utilidade. A interface existente usa React/TypeScript e MapLibre. O trabalho ocorre no branch codex existente e preserva as mudanças da integração regional.

## Direção escolhida

Priorizar o monitor regional na entrada, com links diretos por `view`, mantendo acesso ao estudo e ao cenário demonstrativo. Usar tipografia existente, tons de verde, superfície clara, contraste e foco visíveis. O mapa ocupa o centro e a lista/detalhe ocupa painel lateral rolável. Celular preserva uma área de mapa e acesso aos controles.

Alternativa de ajustes apenas cosméticos mantém as dificuldades de localização de registros. Uma reconstrução completa ampliaria risco e atrasaria utilidade. A escolha é melhorar a jornada existente com poucos componentes reutilizados.

## Funcionalidades

Filtros municipais, período de passagem ancorado no snapshot e situação de revisão, ordenação por observação recente e CSV da seleção. Selecionar ponto ou município centra o mapa; botão restaura a região. Detalhe apresenta horários legíveis, origem e revisão local com feedback. Coleta, meteorologia e fontes ficam em abas próprias. Erros, dados antigos e intervalos de cobertura permanecem explícitos; consulta no browser não é execução do coletor.

## Aceitação

Entrada real e demonstração continuam distinguíveis. Sem mudanças nos dados científicos ou thresholds. Navegação recarregável, filtros sincronizados com mapa/exportação, teclado e formulários funcionais, sem overflow horizontal em390px. Fontes e incerteza permanecem acessíveis. Testes de lógica de filtro/exportação, jornada com revisão e navegação desktop/mobile, tipos/lint/build.
