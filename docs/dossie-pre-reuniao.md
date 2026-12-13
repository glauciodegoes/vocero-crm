# Dossiê pré-reunião automático (concorrentes citados pelo lead)

Implementado em 13/12/2026 (quarta sprint noturna, frente 1), decisão do
Glaucio de manter no formulário a captura de três concorrentes + um
concorrente aspiracional (o "concorrente dos ovos de ouro").

## O que acontece

Quando uma submissão de formulário traz concorrentes citados, o CRM monta
automaticamente uma **nota interna na conversa do lead** (caixa de entrada,
mesmo lugar do alerta de primeiro contato), contendo:

- resumo do lead a partir do formulário (nome, empresa, segmento,
  cidade/região, objetivo, serviço, anúncios, orçamento, prazo, origem);
- cada concorrente direto citado (até três), com os campos públicos a
  conferir — site/oferta, Instagram, Google Meu Negócio, anúncios ativos,
  posicionamento/preço público — todos marcados **"a verificar"**, com
  **links de busca prontos** (Google, Google Maps/Meu Negócio, Instagram,
  Biblioteca de Anúncios da Meta e Central de Transparência do Google),
  já com segmento/cidade no termo quando o lead informou;
- o **concorrente aspiracional destacado** (⭐), como régua do que o lead
  admira, não como alvo direto;
- **onde a GD5 pode atacar**: hipóteses rotuladas `HIPÓTESE:` — nunca fato;
- **perguntas para a reunião**, usando os nomes citados.

Os concorrentes também aparecem na qualificação do card no Pipeline
(`competitor_1..3`, `competitor_aspirational`).

## Honestidade (o que é automático x "a verificar")

- **Automático**: montar a estrutura, os links, as hipóteses e as perguntas
  a partir do que o próprio lead escreveu.
- **Não automático**: nenhum dado de concorrente é coletado (sem custo novo,
  sem serviço externo, sem scraping). Identidade, presença, avaliações,
  anúncios e oferta de cada citado são **"a verificar"** pelo Glaucio nas
  fontes públicas antes da reunião — pode haver homônimo. Sem fonte, o
  dossiê instrui a não afirmar.
- **Nada é enviado ao lead.** É nota interna, como o alerta de SLA.

## De onde os concorrentes são lidos

Todas as fontes da submissão, nesta ordem (fonte posterior só preenche
lacuna): `answers` da submissão, `data` da atividade, `data.ficha` do
complemento (etapa 2) e ficha do contato (só se for da mesma submissão).
Chaves aceitas:

| Campo | Chaves |
|---|---|
| Concorrente 1–3 | `competitor_1..3`, `concorrente_1..3`, `diagnostico_concorrente_1..3` |
| Aspiracional | `competitor_aspirational`, `concorrente_aspiracional`, `diagnostico_concorrente_aspiracional`, `*_ovos_de_ouro` |
| Lista | `competitors`/`concorrentes` (array ou texto separado por `;`) |
| Meta Lead Ads | pergunta personalizada contendo "concorrente" (aspiracional se a pergunta falar em aspiracional/ovos de ouro/referência/admira/igualar) |

Respostas negativas ("nenhum", "não sei", "n/a"…) não viram concorrente.
Duplicados (caixa/acento) são removidos; aspiracional igual a um direto cai
para o próximo candidato válido.

Caminhos de captação cobertos: contato novo (`POST /contacts`), nova
solicitação (atividades), Meta Lead Ads, garantia da conversa do formulário,
complemento etapa 2 (`activities/complemento`) e PATCH de ficha do contato.
Os schemas de contato/atividade passaram a aceitar e guardar
`competitor_1..3` + `competitor_aspirational`.

> Estado em 13/12/2026: o formulário do site (etapas 1 e 2) **ainda não
> envia** esses campos — nem o site nem o CRM capturavam concorrentes. O CRM
> está pronto para receber; falta o site perguntar e enviar (na redução do
> formulário, manter os três + aspiracional, conforme decisão do Glaucio),
> usando as chaves acima (etapa 1: `competitor_*`; etapa 2/ficha:
> `diagnostico_concorrente_*`).

## Idempotência e configuração

- Marcador `[dossie-pre-reuniao:<submissionId>:<hash-do-conjunto>]`: mesmo
  conjunto citado = um dossiê só, mesmo com reenvio/reinício (advisory lock
  por conversa). Se o complemento trouxer conjunto novo, nasce um dossiê
  atualizado.
- `DOSSIE_PRE_REUNIAO=off` desliga a geração sem deploy (padrão: ligado).
  Ver `docker-compose.override.example.yml`.
- Falha na geração nunca desfaz a captação (quem chama trata o erro).

## Código e testes

- Regras puras: `src/server/formulario/dossie-pre-reuniao-config.ts`
- Geração com banco: `src/server/formulario/dossie-pre-reuniao.ts`
  (`gerarDossiePreReuniao`)
- Testes unitários: `tests/unit/dossie-pre-reuniao.test.ts`
