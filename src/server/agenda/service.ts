import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { labelInTz } from "@/lib/time/slots";
import { CONNECTOR_META, type ConnectorId } from "@/lib/agenda-connectors";
import {
  computeAvailability,
  findSlot,
  type AvailableSlot,
} from "@/server/agenda/availability";
import { getSettings, type CalendarSettings } from "@/server/agenda/settings";
import {
  clearOffers,
  findOffered,
  getOffers,
  replaceOffers,
  type OfferedSlot,
} from "@/server/agenda/offers";
import {
  bindConnector,
  markConnectorAuthError,
} from "@/server/agenda/connectors";
import { ConnectorError } from "@/server/agenda/connectors/types";
import { moveLeadToStage } from "@/server/leads/stage-history";
import { publish } from "@/server/events/bus";

/**
 * 015 — Ciclo de vida de la cita y las dos reglas INNEGOCIABLES:
 *
 *  1. Quien conduce la conversación (agente in-process o cerebro externo) solo
 *     puede reservar un instante que ya se ofreció a ESA conversación
 *     (`offered_slot`, comparación por epoch exacto).
 *  2. Al confirmar se re-valida el hueco y la base lo cierra con su índice
 *     único parcial; si se ocupó, se responde `slot_taken` con alternativas
 *     frescas y NO se crea nada. Nunca se confirma una reserva que no se creó.
 *
 * Y una regla de honestidad: la entrega de la reunión (el conector) corre
 * DESPUÉS de escribir la verdad del CRM y es best-effort. Si el proveedor está
 * caído, la cita se crea igual con el enlace pendiente — un tercero no puede
 * costarnos la conversión, ni hacernos prometer un enlace que no existe.
 */

export type BookingErrorCode =
  | "slot_taken"
  | "slot_not_offered"
  | "not_found"
  | "invalid"
  /** La IA intentó crear una segunda cita activa: debe reagendar la existente. */
  | "already_booked"
  /** Hay más de una cita activa y no se indicó cuál mover. */
  | "ambiguous"
  /** Enlace fijo sin URL válida: la IA no confirma la reunión. */
  | "link_unavailable"
  /** Cancelar exige confirmación explícita del cliente. */
  | "confirmation_required"
  /** El calendario del dueño ya tiene otro compromiso en ese horario. */
  | "calendar_conflict"
  /** No se pudo consultar o escribir en el calendario: no se confirma nada. */
  | "calendar_unavailable";

export class BookingError extends Error {
  code: BookingErrorCode;
  /**
   * Horarios para re-ofrecer. En `slot_taken` son alternativas frescas YA
   * registradas como la nueva oferta de la conversación; en `slot_not_offered`
   * es lo que sí se había ofrecido.
   */
  slots: OfferedSlot[];

  constructor(
    code: BookingErrorCode,
    message: string,
    slots: OfferedSlot[] = []
  ) {
    super(message);
    this.name = "BookingError";
    this.code = code;
    this.slots = slots;
  }
}

type BookingRow = typeof schema.booking.$inferSelect;

export type BookingResult = {
  booking: BookingRow;
  meetingLink: string | null;
  linkPending: boolean;
  label: string;
};

/** Cuántas alternativas se devuelven cuando el hueco se ocupó. */
const FRESH_ALTERNATIVES = 3;

/** Enlace válido: URL https absoluta. Sin esto no se confirma una videollamada. */
export function enlaceValido(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" && u.hostname.length > 0;
  } catch {
    return false;
  }
}

export async function createSessionBooking(input: {
  organizationId: string;
  startUtc: string;
  source: "manual" | "ai";
  /** Obligatoria en el camino conversacional; de ella sale el contacto. */
  conversationId?: string | null;
  /** Camino manual del operador. */
  contactId?: string | null;
  notes?: string | null;
  /**
   * true ⇒ exige que el instante figure entre los ofrecidos a la conversación
   * (agente/bot). El operador elige de la disponibilidad que está viendo, así
   * que reserva sin oferta previa.
   */
  requireOffer: boolean;
  /**
   * Solo para el operador: permite una segunda cita activa para el mismo contacto
   * (caso legítimo). La IA nunca la usa: reagenda la existente.
   */
  permitirAdicional?: boolean;
  now?: Date;
}): Promise<BookingResult> {
  const db = getDb();
  const settings = await getSettings(input.organizationId);

  if (Number.isNaN(Date.parse(input.startUtc))) {
    throw new BookingError("invalid", "Instante inválido");
  }

  // Contexto de la conversación: contacto y si es del Laboratorio.
  let isTest = false;
  let contactId = input.contactId ?? null;
  let contactName = "";
  if (input.conversationId) {
    const rows = await db
      .select({
        contactId: schema.conversation.contactId,
        isTest: schema.conversation.isTest,
      })
      .from(schema.conversation)
      .where(
        scoped(
          schema.conversation.organizationId,
          input.organizationId,
          eq(schema.conversation.id, input.conversationId)
        )
      )
      .limit(1);
    const conv = rows[0];
    if (!conv) throw new BookingError("not_found", "Conversación no encontrada");
    isTest = conv.isTest;
    contactId = contactId ?? conv.contactId;
  }

  if (!contactId) {
    throw new BookingError("invalid", "A reunião precisa de um contato");
  }
  contactName = await getContactName(input.organizationId, contactId);

  // REGLA 0: la IA no crea una segunda cita activa para el contacto. Reagendar
  // significa mover la reunión existente (ver rescheduleForConversation).
  // REGLA 0b: la IA no confirma una reunión sin enlace de videollamada válido.
  if (
    input.source === "ai" &&
    settings.connector === "enlace-fijo" &&
    !enlaceValido(settings.meetingLink)
  ) {
    throw new BookingError(
      "link_unavailable",
      "No hay un enlace de videollamada válido configurado: la reunión no puede confirmarse"
    );
  }

  // REGLA 1: solo se reserva lo que se ofreció.
  if (input.requireOffer) {
    if (!input.conversationId) {
      throw new BookingError(
        "invalid",
        "É preciso a conversa para validar a oferta"
      );
    }
    const offers = await getOffers(input.organizationId, input.conversationId);
    if (!findOffered(offers, input.startUtc)) {
      throw new BookingError(
        "slot_not_offered",
        "Esse horário não foi oferecido nesta conversa",
        offers
      );
    }
  }

  // REGLA 2 (primera mitad): el hueco debe seguir libre AHORA.
  const slot = await findSlot(input.organizationId, input.startUtc, {
    now: input.now,
    settings,
  });
  if (!slot) {
    throw new BookingError(
      "slot_taken",
      "Esse horário não está mais disponível",
      await refreshOffer(input.organizationId, input.conversationId, {
        now: input.now,
      })
    );
  }

  let booking: BookingRow;
  try {
    booking = await db.transaction(async (tx) => {
      // Trava por contacto: dos reservas simultáneas del mismo contacto se
      // serializan aquí. La segunda lee la cita de la primera y pide aclaración
      // (o confirma el mismo horario), en vez de crear una duplicada.
      if (contactId) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${contactId}))`);
      }

    // Sin restricción global: solo se frena la duplicidad accidental. Mismo
    // instante = la misma reunión (no se crea otra). Otro horario = ambiguo: la
    // IA debe preguntar si es un reagendamiento o una reunión adicional.
    if (input.source === "ai" && !input.permitirAdicional && contactId) {
      const activas = await citasActivasDelContacto(input.organizationId, contactId, input.now, tx);
      const instante = Date.parse(input.startUtc);
      if (activas.some((a) => a.scheduledAt.getTime() === instante)) {
        throw new BookingError(
          "already_booked",
          "Esa reunión ya está agendada en ese horario"
        );
      }
      if (activas.length > 0) {
        throw new BookingError(
          "ambiguous",
          "El contacto ya tiene una reunión activa en otro horario: ¿quiere reagendarla o es una reunión adicional?"
        );
      }
    }

      const leadRows = await tx
        .select({ id: schema.lead.id })
        .from(schema.lead)
        .where(
          scoped(
            schema.lead.organizationId,
            input.organizationId,
            eq(schema.lead.contactId, contactId)
          )
        )
        .limit(1);

      const inserted = await tx
        .insert(schema.booking)
        .values({
          id: newId("booking"),
          organizationId: input.organizationId,
          kind: "session",
          source: input.source === "ai" ? "ai" : "manual",
          contactId,
          conversationId: input.conversationId ?? null,
          leadId: leadRows[0]?.id ?? null,
          scheduledAt: new Date(slot.startUtc),
          durationMinutes: settings.slotMinutes,
          // Copia histórica: si el negocio cambia de conector, esta cita conserva
          // el que le tocó y sigue hablando con él al moverse o cancelarse.
          connector: settings.connector,
          isTest,
          notes: input.notes ?? null,
        })
        .returning();
      return inserted[0]!;
    });
  } catch (err) {
    // REGLA 2 (segunda mitad): la llave única cierra la carrera del mismo instante.
    if (isUniqueViolation(err)) {
      throw new BookingError(
        "slot_taken",
        "Esse horário acaba de ser ocupado",
        await refreshOffer(input.organizationId, input.conversationId, {
          now: input.now,
        })
      );
    }
    throw err;
  }

  // La oferta cumplió su propósito.
  if (input.conversationId) {
    await clearOffers(input.organizationId, input.conversationId).catch(
      (err) => {
        console.warn(`[agenda] no pude limpiar la oferta: ${err}`);
      }
    );
  }

  // Efectos secundarios: ninguno puede revertir la cita.
  const delivered = await deliverMeeting(booking, settings, contactName);
  await advanceLeadStage(
    input.organizationId,
    contactId,
    input.source === "ai" ? "bot" : "dueno"
  ).catch((err) => {
    console.warn(`[agenda] avance de etapa falló: ${err}`);
  });

  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: delivered.id },
  });

  return {
    booking: delivered,
    meetingLink: delivered.meetingLink,
    linkPending: delivered.linkPending,
    label: labelInTz(slot.startUtc, settings.timezone),
  };
}

export async function createBlock(input: {
  organizationId: string;
  startUtc: string;
  durationMinutes: number;
  notes?: string | null;
}): Promise<BookingRow> {
  if (Number.isNaN(Date.parse(input.startUtc))) {
    throw new BookingError("invalid", "Instante inválido");
  }
  const db = getDb();
  try {
    const inserted = await db
      .insert(schema.booking)
      .values({
        id: newId("booking"),
        organizationId: input.organizationId,
        kind: "block",
        source: "manual",
        scheduledAt: new Date(input.startUtc),
        durationMinutes: input.durationMinutes,
        notes: input.notes ?? null,
      })
      .returning();
    const block = inserted[0]!;
    publish(input.organizationId, {
      type: "booking.updated",
      data: { bookingId: block.id },
    });
    return block;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new BookingError("slot_taken", "Esse horário já está ocupado");
    }
    throw err;
  }
}

export async function rescheduleBooking(input: {
  organizationId: string;
  bookingId: string;
  startUtc: string;
  now?: Date;
}): Promise<BookingResult> {
  const db = getDb();
  const booking = await getOwnBooking(input.organizationId, input.bookingId);
  if (booking.status === "cancelada") {
    throw new BookingError("invalid", "A reunião está cancelada");
  }

  const settings = await getSettings(input.organizationId);
  // excludeBookingId: la propia cita no debe bloquearse a sí misma.
  const slot = await findSlot(input.organizationId, input.startUtc, {
    excludeBookingId: booking.id,
    now: input.now,
    settings,
  });
  if (!slot) {
    throw new BookingError("slot_taken", "Esse horário não está mais disponível");
  }
  // Orden: primero el proveedor, después la base. Si el proveedor no confirma,
  // la reunión original queda como estaba.
  const conEvento = !booking.isTest && !!booking.externalRef;
  const connectorId = (booking.connector ?? settings.connector) as ConnectorId;
  let conn: Awaited<ReturnType<typeof bindConnector>> | null = null;
  if (conEvento) {
    const estado = await estadoAgendaProveedor({
      organizationId: booking.organizationId,
      connectorId,
      settings,
      startUtc: slot.startUtc,
      durationMinutes: booking.durationMinutes,
      ignorarRef: booking.externalRef,
    });
    if (estado === "ocupado") {
      throw new BookingError(
        "calendar_conflict",
        "El calendario del dueño ya tiene otro compromiso en ese horario"
      );
    }
    if (estado === "indisponible") {
      throw new BookingError(
        "calendar_unavailable",
        "No se pudo verificar el calendario; la reunión sigue en su horario original"
      );
    }
    try {
      conn = await bindConnector(input.organizationId, connectorId, settings);
      await conn.updateMeeting(booking.externalRef!, {
        startUtc: slot.startUtc,
        durationMinutes: booking.durationMinutes,
        timezone: settings.timezone,
      });
    } catch (err) {
      console.warn(`[agenda] no se pudo mover la reunión en ${connectorId}: ${err}`);
      throw new BookingError(
        "calendar_unavailable",
        "No se pudo actualizar el calendario; la reunión sigue en su horario original"
      );
    }
  }

  let next: BookingRow;
  try {
    const updated = await db
      .update(schema.booking)
      .set({ scheduledAt: new Date(slot.startUtc), updatedAt: new Date() })
      .where(eq(schema.booking.id, booking.id))
      .returning();
    next = updated[0]!;
  } catch (err) {
    // La base no aceptó el cambio: se devuelve el evento a su horario original.
    if (conn && booking.externalRef) {
      await conn
        .updateMeeting(booking.externalRef, {
          startUtc: booking.scheduledAt.toISOString(),
          durationMinutes: booking.durationMinutes,
          timezone: settings.timezone,
        })
        .catch((e) => console.warn(`[agenda] no se pudo revertir el evento: ${e}`));
    }
    if (isUniqueViolation(err)) {
      throw new BookingError("slot_taken", "Esse horário acaba de ser ocupado");
    }
    throw err;
  }

  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: next.id },
  });
  return {
    booking: next,
    meetingLink: next.meetingLink,
    linkPending: next.linkPending,
    label: labelInTz(slot.startUtc, settings.timezone),
  };
}

/**
 * Reprograma la PRÓXIMA cita activa de la conversación. Es el camino del
 * agente: mover una cita no debería obligar a pausar la IA y pasarle el
 * problema a un humano.
 */
export async function rescheduleForConversation(input: {
  organizationId: string;
  conversationId: string;
  startUtc: string;
  /** Cita concreta a mover. Obligatoria cuando hay más de una activa. */
  bookingId?: string | null;
  now?: Date;
}): Promise<BookingResult> {
  const db = getDb();
  const now = input.now ?? new Date();

  const convRows = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        input.organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new BookingError("not_found", "Conversación no encontrada");

  // Mismas reglas que al crear: el instante nuevo tiene que haberse ofrecido.
  const offers = await getOffers(input.organizationId, input.conversationId);
  if (!findOffered(offers, input.startUtc)) {
    throw new BookingError(
      "slot_not_offered",
      "Esse horário não foi oferecido nesta conversa",
      offers
    );
  }

  const rows = await db
    .select()
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        input.organizationId,
        and(
          eq(schema.booking.contactId, conv.contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .orderBy(asc(schema.booking.scheduledAt));

  let target = rows[0];
  if (input.bookingId) {
    target = rows.find((r) => r.id === input.bookingId);
    if (!target) {
      throw new BookingError("not_found", "Esa cita no está activa para este contacto");
    }
  } else if (rows.length > 1) {
    throw new BookingError(
      "ambiguous",
      "Hay más de una cita activa: indique cuál reagendar",
      []
    );
  }
  if (!target) {
    throw new BookingError("not_found", "Não há uma reunião ativa para mover");
  }

  const result = await rescheduleBooking({
    organizationId: input.organizationId,
    bookingId: target.id,
    startUtc: input.startUtc,
    now: input.now,
  });
  await clearOffers(input.organizationId, input.conversationId).catch(() => {});
  return result;
}

/** Citas activas del contacto de una conversación, con su token de selección. */
export async function listActiveForConversation(input: {
  organizationId: string;
  conversationId: string;
  now?: Date;
}): Promise<
  Array<{ selectionToken: string; label: string; startUtc: string; meetingLink: string | null }>
> {
  const db = getDb();
  const now = input.now ?? new Date();
  const convRows = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        input.organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new BookingError("not_found", "Conversación no encontrada");

  const rows = await db
    .select()
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        input.organizationId,
        and(
          eq(schema.booking.contactId, conv.contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .orderBy(asc(schema.booking.scheduledAt));

  const settings = await getSettings(input.organizationId);
  return rows.map((r) => ({
    selectionToken: r.id,
    label: labelInTz(r.scheduledAt.toISOString(), settings.timezone),
    startUtc: r.scheduledAt.toISOString(),
    meetingLink: r.meetingLink ?? null,
  }));
}

/**
 * Cancela la cita activa del contacto. Exige confirmación explícita, verifica el
 * efecto antes de responder y NO cambia la etapa del lead: cancelar no es perder
 * la oportunidad.
 */
export async function cancelForConversation(input: {
  organizationId: string;
  conversationId: string;
  selectionToken?: string | null;
  bookingId?: string | null;
  confirmation: boolean;
  now?: Date;
}): Promise<{
  bookingId: string;
  status: "cancelada";
  oportunidadeParaAcompanhamento: true;
  label: string;
}> {
  if (input.confirmation !== true) {
    throw new BookingError(
      "confirmation_required",
      "Se requiere confirmación explícita del cliente para cancelar"
    );
  }
  const db = getDb();
  const now = input.now ?? new Date();
  const convRows = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        input.organizationId,
        eq(schema.conversation.id, input.conversationId)
      )
    )
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new BookingError("not_found", "Conversación no encontrada");

  const rows = await db
    .select()
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        input.organizationId,
        and(
          eq(schema.booking.contactId, conv.contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .orderBy(asc(schema.booking.scheduledAt));

  const wanted = input.selectionToken ?? input.bookingId ?? null;
  let target = rows[0];
  if (wanted) {
    target = rows.find((r) => r.id === wanted);
    if (!target) {
      throw new BookingError("not_found", "Esa cita no está activa para este contacto");
    }
  } else if (rows.length > 1) {
    throw new BookingError(
      "ambiguous",
      "Hay más de una cita activa: indique cuál cancelar",
      []
    );
  }
  if (!target) throw new BookingError("not_found", "No hay una cita activa que cancelar");

  const settings = await getSettings(input.organizationId);
  await cancelBooking({ organizationId: input.organizationId, bookingId: target.id });

  // Verificar el efecto antes de confirmar al cliente.
  const after = await db
    .select({ status: schema.booking.status })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        input.organizationId,
        eq(schema.booking.id, target.id)
      )
    )
    .limit(1);
  if (after[0]?.status !== "cancelada") {
    throw new BookingError(
      "invalid",
      "La cancelación no quedó registrada; no se debe confirmar al cliente"
    );
  }

  // Señal de seguimiento: el lead sube por actividad, sin cambiar su etapa.
  // Cancelar no es perder la oportunidad.
  await db
    .update(schema.lead)
    .set({ lastActivityAt: new Date() })
    .where(
      scoped(
        schema.lead.organizationId,
        input.organizationId,
        eq(schema.lead.contactId, conv.contactId)
      )
    )
    .catch(() => {});

  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: target.id },
  });
  return {
    bookingId: target.id,
    status: "cancelada",
    oportunidadeParaAcompanhamento: true,
    label: labelInTz(target.scheduledAt.toISOString(), settings.timezone),
  };
}

/** Idempotente: cancelar una cita ya cancelada no falla ni cambia nada. */
export async function cancelBooking(input: {
  organizationId: string;
  bookingId: string;
}): Promise<void> {
  const db = getDb();
  const booking = await getOwnBooking(input.organizationId, input.bookingId);
  if (booking.status === "cancelada") return;

  const settings = await getSettings(input.organizationId);
  // Primero el proveedor: si no borra el evento, la cita no se cancela en el CRM
  // (así no queda un evento vivo sin cita, ni una cita cancelada con evento).
  if (!booking.isTest && booking.externalRef) {
    const connectorId = (booking.connector ?? settings.connector) as ConnectorId;
    try {
      const conn = await bindConnector(input.organizationId, connectorId, settings);
      await conn.deleteMeeting(booking.externalRef);
    } catch (err) {
      console.warn(`[agenda] no se pudo borrar la reunión en ${connectorId}: ${err}`);
      throw new BookingError(
        "calendar_unavailable",
        "No se pudo cancelar el evento en el calendario; la cita sigue activa"
      );
    }
  }

  try {
    await db
      .update(schema.booking)
      .set({ status: "cancelada", updatedAt: new Date() })
      .where(eq(schema.booking.id, booking.id));
  } catch (err) {
    // Ventana conocida: el evento ya se borró en el proveedor y la base falló.
    // La cita queda activa sin evento; reintentar la cancelación lo concilia
    // (el borrado es idempotente). Queda registrado para revisión.
    console.error(
      `[agenda] PENDIENTE: evento borrado en el proveedor y cita ${booking.id} sigue activa; reintentar la cancelación: ${err}`
    );
    throw new BookingError(
      "calendar_unavailable",
      "El evento se borró pero la cita no pudo cancelarse; reintente la cancelación"
    );
  }

  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: booking.id },
  });
}

export async function markBookingStatus(input: {
  organizationId: string;
  bookingId: string;
  status: "realizada" | "no_show";
}): Promise<void> {
  const db = getDb();
  const booking = await getOwnBooking(input.organizationId, input.bookingId);
  try {
    await db
      .update(schema.booking)
      .set({ status: input.status, updatedAt: new Date() })
      .where(eq(schema.booking.id, booking.id));
  } catch (err) {
    // Reactivar a `realizada` un instante que otra cita ya ocupa.
    if (isUniqueViolation(err)) {
      throw new BookingError("slot_taken", "Esse horário já está ocupado");
    }
    throw err;
  }
  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: booking.id },
  });
}

/**
 * Reintenta la entrega de una cita que quedó sin enlace porque el proveedor
 * falló. Habla con el conector con el que NACIÓ la cita, no con el activo.
 *
 * Sin esto, un hipo del proveedor sería una pérdida silenciosa que nadie
 * repara — que es exactamente lo que pasa hoy en el fork.
 */
export async function retryMeetingLink(input: {
  organizationId: string;
  bookingId: string;
}): Promise<BookingResult> {
  const booking = await getOwnBooking(input.organizationId, input.bookingId);
  if (!booking.linkPending) {
    throw new BookingError("invalid", "Esta reunião não tem um link pendente");
  }
  const settings = await getSettings(input.organizationId);
  const contactName = booking.contactId
    ? await getContactName(input.organizationId, booking.contactId)
    : "";
  const delivered = await deliverMeeting(booking, settings, contactName);

  publish(input.organizationId, {
    type: "booking.updated",
    data: { bookingId: delivered.id },
  });
  return {
    booking: delivered,
    meetingLink: delivered.meetingLink,
    linkPending: delivered.linkPending,
    label: labelInTz(delivered.scheduledAt.toISOString(), settings.timezone),
  };
}

/**
 * Crea la reunión en el proveedor y la guarda en la cita.
 *
 * SANDBOX: una cita del Laboratorio jamás llega a un conector. La aserción va
 * aquí, ANTES de resolver cuál es, para que valga igual para todos — hoy y
 * para el que agregue un fork mañana.
 */
async function deliverMeeting(
  booking: BookingRow,
  settings: CalendarSettings,
  contactName: string
): Promise<BookingRow> {
  if (booking.isTest) return booking;
  const connectorId = (booking.connector ?? settings.connector) as ConnectorId;

  try {
    const conn = await bindConnector(
      booking.organizationId,
      connectorId,
      settings
    );

    // Si la cita YA tiene reunión, esto es un reintento: se vuelve a leer, no
    // se crea otra. Sin esta rama, reintentar el enlace de un evento de Google
    // dejaría al dueño con dos citas en su calendario.
    // Antes de crear el evento se consulta el calendario. Sin respuesta clara
    // (ocupado o indisponible) no se crea nada: la cita queda con enlace
    // pendiente y la IA no confirma reunión ni enlace.
    if (!booking.externalRef) {
      const estado = await estadoAgendaProveedor({
        organizationId: booking.organizationId,
        connectorId,
        settings,
        startUtc: booking.scheduledAt.toISOString(),
        durationMinutes: booking.durationMinutes,
        ignorarRef: null,
      });
      if (estado !== "libre") {
        console.warn(`[agenda] reunión no creada en ${connectorId}: agenda ${estado}`);
        return await persistDelivery(booking.id, {
          externalRef: null,
          meetingLink: null,
          linkPending: true,
        });
      }
    }

    const meeting =
      booking.externalRef && conn.refreshMeeting
        ? await conn.refreshMeeting(booking.externalRef)
        : await conn.createMeeting({
            topic: contactName ? `Cita — ${contactName}` : "Cita",
            startUtc: booking.scheduledAt.toISOString(),
            durationMinutes: booking.durationMinutes,
            timezone: settings.timezone,
            notes: booking.notes ?? undefined,
          });

    return await persistDelivery(booking.id, {
      externalRef: meeting.externalId ?? booking.externalRef,
      meetingLink: meeting.joinUrl,
      // Un conector que promete enlace por cita y no lo trajo todavía deja la
      // cita "sin enlace" — reintentable. `enlace-fijo` sin sala configurada,
      // en cambio, no tiene nada pendiente: simplemente no hay enlace.
      linkPending: CONNECTOR_META[connectorId].perBookingLink && !meeting.joinUrl,
    });
  } catch (err) {
    console.warn(
      `[agenda] el conector ${connectorId} no pudo entregar la reunión: ${err}`
    );
    if (err instanceof ConnectorError && err.isAuthError) {
      await markConnectorAuthError(booking.organizationId, connectorId).catch(
        () => {}
      );
    }
    // La cita ya existe y se queda: el enlace es lo único que falta. Se
    // conserva la referencia externa si ya la había, para que el reintento
    // sepa que no debe crear otra reunión.
    return await persistDelivery(booking.id, {
      externalRef: booking.externalRef,
      meetingLink: null,
      linkPending: true,
    });
  }
}

/**
 * ¿El calendario del proveedor tiene algo ocupado en ese horario? Solo aplica
 * a citas que ya tienen reunión (la propia no cuenta). Un error de la consulta
 * no bloquea: la base sigue siendo la verdad.
 */
async function hayConflictoEnProveedor(
  booking: BookingRow,
  settings: CalendarSettings,
  startUtc: string
): Promise<boolean> {
  if (booking.isTest || !booking.externalRef) return false;
  const connectorId = (booking.connector ?? settings.connector) as ConnectorId;
  try {
    const conn = await bindConnector(booking.organizationId, connectorId, settings);
    if (!conn.hayConflicto) return false;
    return await conn.hayConflicto(startUtc, booking.durationMinutes, booking.externalRef);
  } catch (err) {
    console.warn(`[agenda] no se pudo consultar conflictos en ${connectorId}: ${err}`);
    return false;
  }
}

async function persistDelivery(
  bookingId: string,
  values: {
    externalRef: string | null;
    meetingLink: string | null;
    linkPending: boolean;
  }
): Promise<BookingRow> {
  const db = getDb();
  const rows = await db
    .update(schema.booking)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(schema.booking.id, bookingId))
    .returning();
  return rows[0]!;
}

/**
 * Corre un efecto sobre el proveedor de una cita ya creada (mover, borrar).
 * Best-effort y con el mismo guardarraíl de sandbox. Sin `external_ref` no hay
 * nada que mover: el conector no generó reunión (p. ej. el enlace fijo).
 */
async function withConnector(
  booking: BookingRow,
  settings: CalendarSettings,
  run: (
    conn: Awaited<ReturnType<typeof bindConnector>>,
    externalRef: string
  ) => Promise<void>
): Promise<void> {
  if (booking.isTest || !booking.externalRef) return;
  const connectorId = (booking.connector ?? settings.connector) as ConnectorId;
  try {
    const conn = await bindConnector(
      booking.organizationId,
      connectorId,
      settings
    );
    await run(conn, booking.externalRef);
  } catch (err) {
    console.warn(`[agenda] efecto en ${connectorId} falló: ${err}`);
    if (err instanceof ConnectorError && err.isAuthError) {
      await markConnectorAuthError(booking.organizationId, connectorId).catch(
        () => {}
      );
    }
  }
}

/**
 * Alternativas frescas para re-ofrecer. Si hay conversación, quedan
 * REGISTRADAS como su nueva oferta: el cliente puede aceptar una de inmediato
 * y la validación seguirá siendo válida.
 */
async function refreshOffer(
  organizationId: string,
  conversationId: string | null | undefined,
  opts: { now?: Date }
): Promise<OfferedSlot[]> {
  let fresh: AvailableSlot[] = [];
  try {
    fresh = (await computeAvailability(organizationId, { now: opts.now })).slice(
      0,
      FRESH_ALTERNATIVES
    );
  } catch (err) {
    console.warn(`[agenda] no pude calcular alternativas: ${err}`);
    return [];
  }
  const offers: OfferedSlot[] = fresh.map((s) => ({
    startUtc: s.startUtc,
    label: s.label,
  }));
  if (conversationId && offers.length > 0) {
    await replaceOffers(organizationId, conversationId, offers).catch((err) => {
      console.warn(`[agenda] no pude registrar la nueva oferta: ${err}`);
    });
  }
  return offers;
}

async function getOwnBooking(
  organizationId: string,
  bookingId: string
): Promise<BookingRow> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        eq(schema.booking.id, bookingId)
      )
    )
    .limit(1);
  if (!rows[0]) throw new BookingError("not_found", "Cita no encontrada");
  return rows[0];
}

async function getContactName(
  organizationId: string,
  contactId: string
): Promise<string> {
  const db = getDb();
  const rows = await db
    .select({ name: schema.contact.name })
    .from(schema.contact)
    .where(
      scoped(
        schema.contact.organizationId,
        organizationId,
        eq(schema.contact.id, contactId)
      )
    )
    .limit(1);
  return rows[0]?.name ?? "";
}

/**
 * El lead avanza a la siguiente etapa abierta al agendar — solo hacia adelante,
 * nunca retrocede.
 *
 * Pasa por `moveLeadToStage`, la única puerta que puede escribir `stage_id`:
 * mover el lead y registrar el movimiento en la bitácora son la misma
 * operación. Escribir el UPDATE aquí no truena, solo hace que las gráficas
 * mientan meses después — y hay un test de vigilancia que lo impide.
 */
async function advanceLeadStage(
  organizationId: string,
  contactId: string,
  source: "bot" | "dueno"
): Promise<void> {
  const db = getDb();
  const leads = await db
    .select({ id: schema.lead.id, stageId: schema.lead.stageId })
    .from(schema.lead)
    .where(
      scoped(
        schema.lead.organizationId,
        organizationId,
        eq(schema.lead.contactId, contactId)
      )
    )
    .limit(1);
  const lead = leads[0];
  if (!lead) return;

  const stages = await db
    .select({
      id: schema.pipelineStage.id,
      position: schema.pipelineStage.position,
      kind: schema.pipelineStage.kind,
    })
    .from(schema.pipelineStage)
    .where(scoped(schema.pipelineStage.organizationId, organizationId))
    .orderBy(asc(schema.pipelineStage.position));

  const currentIdx = stages.findIndex((s) => s.id === lead.stageId);
  if (currentIdx < 0) return;
  const nextOpen = stages.find((s, i) => i > currentIdx && s.kind === "open");
  if (!nextOpen) return; // ya está en la última etapa abierta (o en un ancla)

  await moveLeadToStage({
    organizationId,
    leadId: lead.id,
    toStageId: nextOpen.id,
    source,
    extra: { lastActivityAt: new Date() },
  });
}

/** Citas que ocupan agenda de verdad. */
export const ACTIVE_STATUSES = ["agendada", "realizada"] as const;

/** ¿Hay alguna cita activa para este contacto? Lo usa el agente. */
/** Citas activas y futuras del contacto (para duplicidad e intención). */
async function citasActivasDelContacto(
  organizationId: string,
  contactId: string,
  now = new Date(),
  executor: Pick<ReturnType<typeof getDb>, "select"> = getDb()
): Promise<{ id: string; scheduledAt: Date }[]> {
  return executor
    .select({ id: schema.booking.id, scheduledAt: schema.booking.scheduledAt })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        and(
          eq(schema.booking.contactId, contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .limit(10);
}

/** Estado del calendario del proveedor para un horario. */
export type EstadoAgenda = "libre" | "ocupado" | "indisponible";

/**
 * Consulta el calendario del proveedor. Un conector sin consulta de
 * disponibilidad (enlace fijo, Zoom) cuenta como libre. Si la consulta falla,
 * el resultado es "indisponible": nadie confirma sobre una agenda no verificada.
 */
async function estadoAgendaProveedor(args: {
  organizationId: string;
  connectorId: ConnectorId;
  settings: CalendarSettings;
  startUtc: string;
  durationMinutes: number;
  ignorarRef: string | null;
}): Promise<EstadoAgenda> {
  let conn: Awaited<ReturnType<typeof bindConnector>>;
  try {
    conn = await bindConnector(args.organizationId, args.connectorId, args.settings);
  } catch (err) {
    console.warn(`[agenda] no se pudo resolver ${args.connectorId}: ${err}`);
    return "indisponible";
  }
  if (!conn.hayConflicto) return "libre";
  try {
    const choca = await conn.hayConflicto(args.startUtc, args.durationMinutes, args.ignorarRef);
    return choca ? "ocupado" : "libre";
  } catch (err) {
    console.warn(`[agenda] consulta de disponibilidad fallida en ${args.connectorId}: ${err}`);
    return "indisponible";
  }
}

export async function hasActiveBooking(
  organizationId: string,
  contactId: string,
  now = new Date()
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.booking.id })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        organizationId,
        and(
          eq(schema.booking.contactId, contactId),
          eq(schema.booking.kind, "session"),
          inArray(schema.booking.status, [...ACTIVE_STATUSES]),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .limit(1);
  return rows.length > 0;
}

/** 23505 = unique_violation de Postgres. */
function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  if (code === "23505") return true;
  // Drizzle envuelve el error del driver: el código real viaja en `cause`.
  const cause = (err as { cause?: unknown }).cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    (cause as { code?: unknown }).code === "23505"
  );
}
