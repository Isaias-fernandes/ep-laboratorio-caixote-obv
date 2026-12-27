# EP shadow: gestão adaptativa de risco e pares estatísticos (V1)

Somente simulação experimental; nenhum pedido, chamada de execução, credencial, histórico local persistente ou Supabase. Não modifica os cinco motores nem A/B.

## Integração
Módulos `automation/portfolio-risk-shadow.mjs` e `automation/pairs-shadow.mjs` exportam `collectPortfolioRisk({assets,observedAt,previous})` e `collectPairsShadow({assets,observedAt,previous})`. Cada chamada devolve `{snapshot,records,metrics}`. `assets` contém objetos `{symbol,raw:{'1m':bars,'15m':bars,'1h':bars},sources:{'1m':source,'15m':source,'1h':source},observedAt}`; admite `updatedAt` como timestamp da coleta individual. `observedAt` global é o momento real após coletar, nunca horário inferido do fechamento. OHLC: `{t,o,h,l,c,v}`, t epoch ms de abertura, ordem crescente. Os dados não contêm ordens nem posições reais. Use **apenas TiDB** para os registros no formato ingest/h1 e os snapshots de estado (persistir registros antes de publicar checkpoint; preservar snapshot anterior se a gravação falhar). `eventKey` deduplica reexecuções lógicas; id de nascimento inclui a hora real para que um retry não reescreva a observação anterior. Não inclua os arrays raw no estado.

### Risco/saída
- Fonte experimental: leitura do Motor 2 V2 (baseline H1 ou M15, preferência H1 caso simultâneos; conflito abstenção).
- Capital de referência 10.000 USD, sem alavancagem real; risco projetado 0,5% por posição, 2% total, 1% para ativos com correlação absoluta H1 acima de 0,7, 100% exposição bruta, máximo 5 posições; uma por símbolo. Correl. desconhecida com posição aberta => absteção. Orçamento sem reinvestimento acima do capital de referência.
- Stop inicial de 1,5 ATR14 (mínimo 0,3%; acima de 3% abstenção), alvo 2R, máximo 24h. Depois de fechamento favorável 1R, o stop é estreitado para custo estimado a partir da próxima vela. Simulação por M1 fechado com entrada na próxima abertura completa **depois da observação real**, e não no preço do sinal. Se ambos os limites tocam na mesma vela, assume stop conservador e registra ambiguidade; gap de abertura pode exceder o risco projetado.
- Taxa e slippage hipotéticos de 5 bps cada por lado, mais funding adverso hipotético de 1 bp/8h; sem financiamento, liquidação, execução de livro ou taxas históricas reais. PnL verificado só para resultados completos; gaps/venue change marcados UNVERIFIED, com gross reservado para não simular lucro zero nesses casos. Drawdown de **checkpoints realizados**, não patrimônio marcado a mercado.
- Padrões TiDB: EP_ADAPTIVE_RISK_TRADE, EP_ADAPTIVE_RISK_DECISION e EP_ADAPTIVE_RISK_HEALTH.

### Pares
- Piloto fixo ETH/AAVE/XRP/ZEC/NEAR contra BTC, no mesmo venue. Beta OLS em log preços, intercepto, desvio residual, correlação de log retornos H1 e AR(1) do resíduo estimados com 120 velas anteriores sincronizadas, excluindo a vela de sinal. Beta positivo entre 0,25 e 3; correlação ≥0,7, AR(1) em (0,0.98). Isso não comprova cointegração nem lucratividade.
- Entrada de dislocação 2≤|z|≤3,5 (comprar resíduo barato ou vender caro); beta e parâmetros congelados durante episódio. Exposição hipotética bruta USD 1.000 dividida entre perna alt e BTC na proporção 1:beta, sem alavancagem, máximo 2 pares abertos/reservados. Não simula exposição real, cross margin ou empréstimo.
- Entrada na próxima abertura M1 pareada após observação efetiva; gatilhos de saída só em fechamentos sincronizados (retorno a z=0,5, z adverso 4, perda líquida de 3%, retorno líquido 1,5% ou 24h), execução simulada na próxima abertura simultânea. High e low independentes das pernas não são somados como preço conjunto real. Gaps/venue change => UNVERIFIED; ausência temporária de BTC/perna mantém estado anterior. Custos hipotéticos equivalentes ao módulo de risco. Fills e saídas são reconstruções causais de velas, não observações intrabar/live.
- Padrões TiDB: EP_STATISTICAL_PAIRS_TRADE, EP_STATISTICAL_PAIRS_DECISION e EP_STATISTICAL_PAIRS_HEALTH.

Para testar: `node --test automation/portfolio-pairs-shadow.test.mjs`. As configurações são hipóteses provisórias e requerem validação prospectiva e fora da amostra. Nenhuma regra pode virar sinal ou ordem oficial automaticamente.

O rótulo genérico SHARED_H1_CACHE não confirma o venue e não é aceito como prova de alinhamento. O coletor de integração usa fonte direta no piloto quando necessário, fora dos dados dos motores oficiais.
