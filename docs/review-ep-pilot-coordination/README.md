# Revisão isolada: coordenação do piloto EP
**Rascunho. Não promover nem ativar.** Piloto ACTIVE interrompido em 31/12 às 19:53:12 UTC. Nenhum indicador, fórmula, critério oficial/A/B, cron nativo ou armazenamento histórico foi alterado.

- Workflow A/B marcado com slot não chama o coletor oficial quando falta contexto; mantém leitura posterior e abstinência de confluência sem contexto atual.
- Workflow nativo e manual sem slot mantém fallback existente. Ambas workflows recebem input ISO opcional e run-name de correlação.
- Recibo de observação de cinco motores pode agora incluir slot/run ID experimental, quando validado; identidade, preço, direção, score e horários são os mesmos. Recibos antigos não são reescritos.
- O código e o teste integrado do Worker ficam **no repositório privado**, sem mover refs nem gerar preview. Não há patch Worker neste HEAD público.
- Testes locais Node 24: integração simulada com adapter exato, 3/3 cenários principais (incluindo sete variantes de bloqueios); suíte dispatch 12/12, recibos Worker 7/7, recibos Lab 11/11 e política A/B 2/2. Sem conexão a serviços reais.
- Antes de promover, obter autorização para infraestrutura, manter piloto desligado, validar CI, planejar entregas Lab separadas e Worker depois, medir sem POST e só então autorizar novo piloto limitado. O PR não deve ser mesclado diretamente se exigir zero sobreposição simultânea de workflows push nativos.
