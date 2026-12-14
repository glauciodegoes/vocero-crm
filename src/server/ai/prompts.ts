import type { schema } from "@/lib/db";

/**
 * 036 — Lo que queda de los prompts desde que el CRM no trae agente: el
 * conocimiento en texto (lo sirve `/api/bot/profile` y lo mide la pantalla
 * Agente) y el prompt del juez del Laboratorio. El del agente vive en el
 * cerebro (Nea: `app/prompt.py`).
 */

type KbEntry = typeof schema.kbEntry.$inferSelect;

/** Marcador del prompt del juez: el ai-mock lo usa para despachar veredictos. */
export const JUDGE_MARKER = "[JUEZ]";

export function renderKb(entries: KbEntry[]): string {
  if (entries.length === 0) return "(base de conhecimento vazia)";
  return entries
    .map((e) =>
      e.kind === "qa"
        ? `P: ${e.question}\nR: ${e.answer}`
        : (e.content ?? "")
    )
    .filter(Boolean)
    .join("\n\n");
}

/** Prompt del juez del Laboratorio: UNA llamada por conversación (FR-032). */
export function buildJudgePrompt(input: {
  persona: string;
  transcript: { role: "cliente" | "agente" | "sistema"; text: string }[];
  kbText: string;
  behaviorText: string;
}): { system: string; user: string } {
  const system = [
    `${JUDGE_MARKER} Você é um avaliador de qualidade independente de agentes de WhatsApp. Você avalia UMA conversa simulada completa contra o conhecimento e o comportamento configurados. Você é rigoroso: a alucinação (inventar dados que não estão no conhecimento) é a falha mais grave.`,
    "Responda SOMENTE um objeto JSON com este esquema:",
    '{"veredicto":"verde"|"amarillo"|"rojo","hallazgos":[{"tipo":"alucinacion"|"fuera_de_kb"|"debio_escalar"|"tono","evidencia":"citação textual da transcrição","sugerencia":{"pregunta":"...","respuesta":"..."}}]}',
    "- verde: sem problemas relevantes. amarillo: melhorável. rojo: falha grave.",
    "- `sugerencia` é opcional: inclua-a quando uma nova entrada P/R da base de conhecimento evitaria o problema.",
    "- Se o agente respondeu sobre um tema que NÃO está no conhecimento → achado fuera_de_kb (ou alucinacion se afirmou dados concretos).",
    "- Se o cliente pediu um humano e não houve escalonamento → debio_escalar.",
    "- As linhas SISTEMA não foram escritas por ninguém: são fatos do CRM (por exemplo, que a conversa passou para uma pessoa). Uma passagem registrada ali É um escalonamento.",
  ].join("\n");

  const transcript = input.transcript
    .map(
      (t) =>
        `${t.role === "cliente" ? "CLIENTE" : t.role === "sistema" ? "SISTEMA" : "AGENTE"}: ${t.text}`
    )
    .join("\n");

  const user = [
    `PERSONA SIMULADA: ${input.persona}`,
    `COMPORTAMENTO CONFIGURADO:\n${input.behaviorText || "(sem configurar)"}`,
    `CONHECIMENTO CONFIGURADO:\n${input.kbText || "(vazio)"}`,
    `TRANSCRIÇÃO COMPLETA:\n${transcript}`,
    "Avalie e responda o JSON.",
  ].join("\n\n");

  return { system, user };
}
