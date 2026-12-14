import { z } from "zod";
import { requireSession, UnauthorizedError, type SessionContext } from "@/lib/auth/session";

/** Respuesta de error estándar de la API interna (contrato api.md). */
export function apiError(
  status: number,
  code: string,
  message: string
): Response {
  return Response.json({ error: { code, message } }, { status });
}

/**
 * Envuelve un route handler autenticado: resuelve la sesión (401 si no hay),
 * captura errores no controlados (500 sin stack) y deja pasar Response.
 */
export function withAuth<Args extends unknown[]>(
  handler: (session: SessionContext, ...args: Args) => Promise<Response>
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    let session: SessionContext;
    try {
      session = await requireSession();
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        return apiError(401, "unauthorized", "Não autenticado");
      }
      throw err;
    }
    try {
      return await handler(session, ...args);
    } catch (err) {
      console.error("[api] error no controlado:", err);
      return apiError(500, "internal", "Erro interno");
    }
  };
}

/** Parsea el body JSON con un esquema Zod; inválido → Response 422. */
export async function parseBody<T>(
  req: Request,
  schema: z.ZodType<T>
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: apiError(422, "invalid_body", "O corpo deve ser um JSON válido"),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join(".") || "body"}: ${mensagemDeValidacao(i.message)}`)
      .join("; ");
    return {
      ok: false,
      response: apiError(422, "invalid_body", detail),
    };
  }
  return { ok: true, data: parsed.data };
}

/**
 * As mensagens padrão do Zod vêm em inglês e vazariam para a tela pelo
 * detalhe do 422. Traduz os padrões conhecidos; mensagem customizada (já em
 * pt-BR nos schemas) passa intacta.
 */
export function mensagemDeValidacao(message: string): string {
  const regras: [RegExp, string][] = [
    [/^Invalid input: expected (.+), received undefined$/, "campo obrigatório (esperado: $1)"],
    [/^Invalid input: expected (.+), received (.+)$/, "valor inválido (esperado: $1; recebido: $2)"],
    [/^Too small: expected string to have >=(\d+) characters?$/, "texto curto demais (mínimo de $1 caracteres)"],
    [/^Too big: expected string to have <=(\d+) characters?$/, "texto longo demais (máximo de $1 caracteres)"],
    [/^Too small: expected array to have >=(\d+) items?$/, "itens de menos (mínimo de $1)"],
    [/^Too big: expected array to have <=(\d+) items?$/, "itens demais (máximo de $1)"],
    [/^Too small: expected number to be >=(.+)$/, "número pequeno demais (mínimo: $1)"],
    [/^Too big: expected number to be <=(.+)$/, "número grande demais (máximo: $1)"],
    [/^Invalid email address$/, "e-mail inválido"],
    [/^Invalid url$/, "URL inválida"],
    [/^Invalid string: must match pattern (.+)$/, "formato inválido (padrão: $1)"],
    [/^Invalid option: expected one of (.+)$/, "opção inválida (esperado um de: $1)"],
    [/^Required$/, "campo obrigatório"],
    [/^Expected (.+), received (.+)$/, "valor inválido (esperado: $1; recebido: $2)"],
    [/^String must contain at least (\d+) character\(s\)$/, "texto curto demais (mínimo de $1 caracteres)"],
    [/^String must contain at most (\d+) character\(s\)$/, "texto longo demais (máximo de $1 caracteres)"],
    [/^Array must contain at least (\d+) element\(s\)$/, "itens de menos (mínimo de $1)"],
    [/^Array must contain at most (\d+) element\(s\)$/, "itens demais (máximo de $1)"],
    [/^Invalid email$/, "e-mail inválido"],
    [/^Invalid enum value\. Expected (.+), received (.+)$/, "opção inválida (esperado: $1; recebido: $2)"],
  ];
  for (const [re, troca] of regras) {
    if (re.test(message)) return message.replace(re, troca);
  }
  return message;
}
