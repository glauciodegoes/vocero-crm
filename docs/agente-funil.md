# Agente do funil — classificação inicial do lead (GD5)

Primeira etapa do processo desenhado pelo Glaucio: lead novo cai no CRM, o
agente qualifica com o que o formulário já coletou e informa se é **lead bom**,
**observar** ou **fraco**, com pontuação e motivos, em nota interna na conversa
do formulário. Quem entra em contato e marca a reunião é o Glaucio; depois ele
devolve o agendamento ao agente, que dá continuidade até entregar documentos
(etapas seguintes ainda dependem do detalhamento do processo por ele).

Procedimento completo (skill reutilizável): Drive da GD5 em
`01 - GD5 Ads | Marketing e Vendas/06 - OPERAÇÕES E PROCESSOS/BASE DE
CONHECIMENTO E AGENTES IA [GD5-BASE2026]/03 - COMERCIAL E VENDAS [GD5-BASE2026]`
e cópia na VPS em `/srv/gd5/documentation/ecosystem/`.

## O que está implementado

- Regras puras em `src/server/formulario/classificacao-lead.ts` (sem banco,
  sem rede, sem LLM — custo zero e determinístico).
- Integração em `src/server/formulario/primeiro-contato.ts`: nota interna
  idempotente `[classificacao-funil:<submissionId>]` criada junto do alerta de
  primeiro contato ou pela varredura de 15 minutos, quando o complemento do
  diagnóstico (`diagnostico_*`) chega depois da submissão.
- Fontes: ficha do contato (`diagnostico_*`), atividade da submissão
  (`commercial_activity.data`/`data.ficha`), `answers` (Meta Lead Ads já
  mapeado), telefone/e-mail e consentimento registrados.
- Concorrentes citados em qualquer campo `*concorrent*`/`*competitor*` entram
  na nota como insumo do dossiê pré-reunião. O formulário atual do site não
  captura concorrentes — a nota diz isso explicitamente.

## Critérios (0–100, regras v1)

| Critério | Máx. | Leitura |
|---|---:|---|
| Orçamento | 25 | faixa informada, pontuada pelo piso (conservador) |
| Prazo para começar | 20 | imediato > 30 dias > 3 meses > pesquisando |
| Experiência com anúncios | 15 | já investe > já investiu > nunca |
| Estrutura de atendimento | 10 | equipe > responsável/automatizado > sozinho |
| Objetivo claro | 5 | objetivo definido no formulário |
| Empresa e segmento | 10 | empresa 6 + segmento 4 |
| Contatabilidade e consentimento | 15 | telefone 6 + e-mail 3 + consentimento 6 |

- `>= 60` com dados suficientes: **lead bom**.
- `35–59` com dados suficientes: **observar**.
- `< 35` com dados suficientes: **fraco** (nunca descartado automaticamente).
- Sem dados de qualificação suficientes (menos de 3 critérios informados e
  sem orçamento+prazo): **observar (dados insuficientes)**, com a lista do que
  falta coletar. Campo ausente pontua zero e nunca vira inferência negativa.

## Limites (o que esta etapa não faz)

- Nenhuma mensagem nova ao lead; Sophia continua como está.
- Etapa do pipeline e prioridade do card não são alteradas (prioridade é
  decisão humana; mover etapa aguarda o processo detalhado pelo Glaucio).
- Nenhum descarte, arquivamento ou perda automática de lead.

## Configuração (ambiente)

```text
FUNIL_CLASSIFICACAO=on                # off desliga sem deploy
FUNIL_LEAD_BOM_MIN=60
FUNIL_LEAD_OBSERVAR_MIN=35
FUNIL_CLASSIFICACAO_ESPERA_MIN=60     # espera pelo complemento do diagnóstico
FUNIL_CLASSIFICACAO_JANELA_HORAS=72   # varredura sem nota retroativa
```

Reversão: `FUNIL_CLASSIFICACAO=off` no override + recriar o app, ou restaurar
o backup do override do deploy. As notas já criadas são internas e podem ser
apagadas sem efeito colateral.
