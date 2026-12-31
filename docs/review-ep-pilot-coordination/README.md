# Revisão isolada: coordenação do piloto EP (31/12/2026)

**Não ativar nem promover automaticamente.** Piloto ACTIVE pausado em 31/12 às 19:53:12 UTC após observar fallback concorrente. As cinco fórmulas oficiais, A/B, TiDB-only, parâmetros de sinal e cron nativo permanecem intocados.

- Workflow A/B marcado com slot não chama o coletor oficial quando falta contexto; mantém leitura posterior existente, validação de contemporaneidade e abstinência de confluência se contexto ausente.
- Workflow manual/nativo sem slot mantém fallback existente. Ambas workflows aceitam input ISO opcional. Run name correlaciona EP_PILOT_V2 + tipo + slot.
- `worker-dispatch-coordination.patch` contém mudanças **não aplicadas ao Worker**. Base: Worker main código PR #14, 9bf99364bf31b50170a767be8d6b750aedf80fff. Preview Cloudflare usa TiDB real e está habilitado, portanto não foi feito push nesse repo.
- A correção Worker envia input de slot; aceita reconciliação apenas com run marcado único; permite o slot seguinte apenas se próprio run anterior aceito, identificado, concluído com sucesso. Outras execuções recentes ou ativas, falhas, quarentena, POST incerto e ambiguidade mantêm bloqueio. Não há retry POST.
- Ordem antes de promover, sob autorização separada: revisar diff, validar CI, resolver isolamento preview, manter piloto desligado, promover workflows Lab primeiro, Worker segundo. Testar via modo de medição e novo piloto controlado com correlação e expiração válidas.
- Testes locais Node 24: suíte Worker dispatch (12/12), módulo política A/B (2/2), sintaxe scanner, YAML e contrato de nomes/inputs. Não há execução real pelo patch; falta validação end-to-end em ambiente isolado.
