# Radar de eventos oficial — Radar Ignição V2 (experimento)

Módulo puro de contexto de risco, isolado: não gera entrada, não infere direção, não faz chamadas externas, não grava dados, não agenda, não interfere nos cinco motores nem no A/B. Não é validado como filtro para operação. As janelas default de 60 min antes / 120 min depois são hipóteses a testar, não recomendação operacional.

```js
import { calendar2027, CALENDAR_VERIFIED_AT, eventRadar } from './official-events.mjs';
const records = calendar2027(CALENDAR_VERIFIED_AT);
const context = eventRadar(records, '2027-01-27T18:45:00Z', {
  preMinutes: 60, postMinutes: 120, newsPostMinutes: 120
});
```

## Fontes verificadas do futuro calendário de 2027

- [Fed — revisão de 12/11/2026 às 12:45 EST](https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm): jan 26–27; mar 16–17; abr 27–28; jun 8–9; jul 27–28; set 14–15; out 26–27 (estratégia); nov 16–17. Substituiu a reunião de dezembro de 2027.
- [Fed — calendário atual](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm), consultado em 31/12/2026. As reuniões são tentativas até confirmadas na reunião anterior.
- [Fed — regra usual do horário, comunicado inicial](https://www.federalreserve.gov/newsevents/pressreleases/monetary20250905a.htm): decisão às 14h ET, coletiva às 14h30 ET no segundo dia. Não são promessas de horário. A revisão indica decisão como de costume exceto na reunião de outubro.

Há 14 pontos previstos de risco (7 decisões e 7 coletivas) e um intervalo de dias locais para a reunião de estratégia. Outubro não recebe horário intradiário inventado ou decisão de taxa. Conversão para UTC usa America/New_York, inclusive DST. As datas podem mudar; a consulta não prova cobertura atualizada em 2027.

## Contrato de dados para integração futura somente leitura

- Uma fonte oficial independente (Fed, SEC, Treasury, BLS, BEA) entrega um item normalizado. O domínio HTTPS permitido é mera validação de formato; um operador ou ingestão futuramente autorizada deve confrontar conteúdo, hora de publicação e origem com a página oficial. Não há scraping, chamada API, segredo, cron ou integração instalada neste módulo.
- Cada versão tem `id` estável, `revision` inteira positiva, `kind` (FOMC_DECISION, FOMC_PRESS, FOMC_STRATEGY ou NEWS), `source` URL oficial, `title`, `publishedAt` UTC exato verificável e `knownAt` UTC exato da efetiva aquisição no EP. Se não há hora oficial ou evidência de aquisição, abstenha-se; não use meia-noite, horário de scraping antigo ou horário de publicação como substituto.
- Para evento programado: `startAt` / `endAt` UTC, `tentative` boolean, `precision`. Para manchete: a janela começa na publicação, mas só pode ser visível após sua aquisição. Notícia anterior à janela não é um evento novo por chegar atrasada. Não há estimativa de direção.
- O calendário futuro fornecido no código foi verificado em 31/12/2026 às 20:28:21 UTC; não serve para um backtest anterior à aquisição. Preserve todas as versões, incluindo `cancelled:true`; nunca substitua memória temporal passada com revisão de calendário futura. Dados históricos novos exclusivamente em TiDB, inclusive publicação, aquisição e revisão imutáveis, caso uma integração futura venha a ser autorizada.
- O chamador futuro fornece somente registros conhecidos no momento da consulta; o módulo repete a barreira `knownAt <= asOf` e exige `publishedAt <= knownAt`. Evite alimentar resultado de notícia, preço ou conteúdo publicado depois de `asOf`. Duplicatas/revisões conflitantes ficam de fora.
- A ausência de eventos conhecidos retorna NO_KNOWN_ACTIVE_WINDOW, cobertura UNVERIFIED. Não é sinal de segurança nem prova de inexistência de notícias. Nenhum backtest de desempenho do radar foi executado por falta de snapshots de calendário e notícias com aquisição histórica comprovada.
- Para validar em retrospecto: para cada evento devidamente registrado, janelas pre/post e grupo controle do mesmo ativo/timeframe/dia horário, timestamp de aquisição e entrada no candle fechado seguinte, compare MAE/MFE e retorno pós-custo, sem inferir causa. Fixe parâmetros antes do teste fora da amostra. Não promova regra automática sem validação.

## Teste independente

```bash
node experiments/ignition-v2/official-events.test.mjs
```

Fixtures puramente sintéticas: validação de data UTC, DST, calendário revisado, notícia indisponível antes de sua aquisição, publicação incoerente, domínio falso, cancelamento e conhecimento de revisão futura. Nenhum evento de mercado, chave, histórico, ordens ou dado de usuário foi gravado.
