import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 015 — La carrera del hueco (FR-006).
 *
 * Dos confirmaciones simultáneas del mismo instante pasan las dos la
 * re-validación —entre leer y escribir cabe la otra— y es la BASE quien las
 * separa, con el índice único parcial. Lo que se fija aquí es la traducción de
 * ese choque: `23505` ⇒ `slot_taken` CON alternativas frescas, y jamás una
 * cita creada.
 *
 * La carrera de verdad, con dos peticiones concurrentes contra la app viva, la
 * corre el arnés E2E: esto asegura que cuando ocurra, la respuesta sea útil.
 */

const settings = {
  weeklyHours: { wed: [{ start: "09:00", end: "18:00" }] },
  slotMinutes: 30,
  bufferMinutes: 0,
  minNoticeHours: 0,
  maxDaysAhead: 7,
  timezone: "America/Mexico_City",
  connector: "enlace-fijo" as const,
  meetingLink: "https://meet.ejemplo.com/sala",
};

const SLOT = "2026-08-05T15:00:00.000Z";

const ALTERNATIVES = [
  { startUtc: "2026-08-05T15:30:00.000Z", endUtc: "…", label: "mié 5 ago, 09:30" },
  { startUtc: "2026-08-05T16:00:00.000Z", endUtc: "…", label: "mié 5 ago, 10:00" },
];

const replaceOffers = vi.fn(async () => {});
const clearOffers = vi.fn(async () => {});
const moveLeadToStage = vi.fn(async () => ({ ok: true as const }));
const createMeeting = vi.fn(async () => ({
  externalId: null,
  joinUrl: settings.meetingLink,
}));

/** Mock de transacción: la misma instancia actúa como `tx`. */
function withTx<T extends Record<string, unknown>>(d: T): T & { transaction: (fn: (t: T) => unknown) => unknown; execute: (q?: unknown) => Promise<unknown[]> } {
  const out = d as T & { transaction: (fn: (t: T) => unknown) => unknown; execute: (q?: unknown) => Promise<unknown[]> };
  out.transaction = (fn) => fn(out);
  out.execute = async (q?: unknown) => { executed.push(q); return []; };
  return out;
}
const executed: unknown[] = [];

vi.mock("@/server/agenda/settings", () => ({
  getSettings: async () => settings,
}));

vi.mock("@/server/agenda/availability", () => ({
  // El hueco se ve libre al re-validar: la otra confirmación aún no escribía.
  findSlot: async () => ({ startUtc: SLOT, endUtc: "…", label: "mié 5 ago, 09:00" }),
  computeAvailability: async () => ALTERNATIVES,
}));

vi.mock("@/server/agenda/offers", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/offers")>();
  return {
    ...original,
    getOffers: async () => [{ startUtc: SLOT, label: "mié 5 ago, 09:00" }],
    replaceOffers,
    clearOffers,
  };
});

vi.mock("@/server/agenda/connectors", () => ({
  bindConnector: async () => ({
    id: "enlace-fijo",
    createMeeting,
    updateMeeting: async () => {},
    deleteMeeting: async () => {},
    testConnection: async () => ({ ok: true }),
  }),
  markConnectorAuthError: async () => {},
}));

vi.mock("@/server/leads/stage-history", () => ({ moveLeadToStage }));
vi.mock("@/server/events/bus", () => ({ publish: () => {} }));

/** Cola de resultados para cada `select(...).limit(n)` en orden de llamada. */
const selectRows: unknown[][] = [];
/** Si tiene algo, el INSERT lo lanza en vez de insertar. */
let insertThrows: unknown = null;
const inserted: unknown[] = [];

function chain(rows: unknown[]) {
  const c: Record<string, unknown> = {};
  for (const m of ["from", "where", "leftJoin", "innerJoin"]) {
    c[m] = () => c;
  }
  // `orderBy` puede terminar la consulta (await directo, como en el funil) o
  // seguir con `.limit`: en ambos casos devuelve las filas.
  c.orderBy = () => Object.assign(Promise.resolve(rows), { limit: () => Promise.resolve(rows) });
  c.limit = () => Promise.resolve(rows);
  return c;
}

vi.mock("@/lib/db", () => ({
  getDb: () => withTx({
    select: () => chain(selectRows.shift() ?? []),
    insert: () => ({
      values: (v: unknown) => ({
        returning: () => {
          if (insertThrows) return Promise.reject(insertThrows);
          inserted.push(v);
          return Promise.resolve([
            {
              ...(v as object),
              scheduledAt: new Date(SLOT),
              meetingLink: null,
              linkPending: false,
              isTest: false,
              externalRef: null,
            },
          ]);
        },
      }),
    }),
    update: () => ({
      set: (v: unknown) => ({
        where: () => ({
          returning: () =>
            Promise.resolve([
              {
                id: "bk_1",
                organizationId: "org_1",
                scheduledAt: new Date(SLOT),
                durationMinutes: 30,
                isTest: false,
                connector: "enlace-fijo",
                notes: null,
                contactId: "ct_1",
                ...(v as object),
              },
            ]),
        }),
      }),
    }),
  }),
  schema: {
    booking: {},
    conversation: { organizationId: "organizationId", id: "id" },
    contact: { organizationId: "organizationId", id: "id", name: "name" },
    lead: { organizationId: "organizationId", contactId: "contactId" },
    pipelineStage: { organizationId: "organizationId" },
    offeredSlot: {},
  },
}));

function primeLookups() {
  // 1) la conversación, 2) el nombre del contacto, 3) el lead
  selectRows.push([{ contactId: "ct_1", isTest: false }]);
  selectRows.push([{ name: "Ana" }]);
  // REGLA 0 (IA): ¿ya tiene cita activa? En esta suite, no.
  selectRows.push([]);
  selectRows.push([{ id: "ld_1" }]);
}

describe("la carrera del hueco", () => {
  beforeEach(() => {
    selectRows.length = 0;
    inserted.length = 0;
    insertThrows = null;
    replaceOffers.mockClear();
    clearOffers.mockClear();
  });

  it("un 23505 se traduce a slot_taken con alternativas frescas, sin crear la cita", async () => {
    const { createSessionBooking, BookingError } = await import(
      "@/server/agenda/service"
    );
    primeLookups();
    insertThrows = { code: "23505" };

    const promise = createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_1",
      startUtc: SLOT,
      source: "ai",
      requireOffer: true,
    });

    await expect(promise).rejects.toBeInstanceOf(BookingError);
    await promise.catch((err) => {
      expect(err.code).toBe("slot_taken");
      // Con alternativas concretas: sin ellas, la conversación se queda sin
      // salida y el cliente sin cita.
      expect(err.slots).toHaveLength(2);
      expect(err.slots[0].label).toBe("mié 5 ago, 09:30");
    });

    // Y quedan REGISTRADAS como la nueva oferta: el cliente puede aceptar una
    // de inmediato y la validación seguirá siendo válida.
    expect(replaceOffers).toHaveBeenCalledOnce();
    expect(inserted).toHaveLength(0);
  });

  it("el 23505 también se reconoce cuando el driver lo envuelve en `cause`", async () => {
    const { createSessionBooking } = await import("@/server/agenda/service");
    primeLookups();
    insertThrows = Object.assign(new Error("insert falló"), {
      cause: { code: "23505" },
    });

    await expect(
      createSessionBooking({
        organizationId: "org_1",
        conversationId: "cv_1",
        startUtc: SLOT,
        source: "ai",
        requireOffer: true,
      })
    ).rejects.toMatchObject({ code: "slot_taken" });
  });

  it("un error que NO es la carrera se propaga tal cual, sin disfrazarse de slot_taken", async () => {
    const { createSessionBooking } = await import("@/server/agenda/service");
    primeLookups();
    insertThrows = { code: "23503", message: "foreign key" };

    await expect(
      createSessionBooking({
        organizationId: "org_1",
        conversationId: "cv_1",
        startUtc: SLOT,
        source: "ai",
        requireOffer: true,
      })
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("un instante que nunca se ofreció se rechaza ANTES de tocar la base", async () => {
    const { createSessionBooking } = await import("@/server/agenda/service");
    primeLookups();

    const promise = createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_1",
      // Libre y válido, pero jamás ofrecido en esta conversación.
      startUtc: "2026-08-05T20:00:00.000Z",
      source: "ai",
      requireOffer: true,
    });

    await expect(promise).rejects.toMatchObject({ code: "slot_not_offered" });
    await promise.catch((err) => {
      // Se devuelve lo que SÍ se ofreció, para que se re-ofrezca en vez de
      // inventar.
      expect(err.slots[0].startUtc).toBe(SLOT);
    });
    expect(inserted).toHaveLength(0);
  });
});

describe("P0 Sophia: la IA no duplica citas", () => {
  beforeEach(() => {
    selectRows.length = 0;
    inserted.length = 0;
    insertThrows = null;
  });

  it("la IA no duplica la misma reunión: mismo horario → already_booked, sin insertar", async () => {
    const { createSessionBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([{ contactId: "ct_1", isTest: false }]); // conversación
    selectRows.push([{ name: "Ana" }]); // nombre
    selectRows.push([{ id: "bk_existente", scheduledAt: new Date(SLOT) }]); // misma hora activa

    const promise = createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_1",
      startUtc: SLOT,
      source: "ai",
      requireOffer: false,
    });
    await expect(promise).rejects.toBeInstanceOf(BookingError);
    await promise.catch((err) => expect(err.code).toBe("already_booked"));
    expect(inserted).toHaveLength(0);
  });

  it("la IA ante otra hora con cita activa pide aclaración (ambiguous), sin insertar", async () => {
    const { createSessionBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([{ contactId: "ct_1", isTest: false }]);
    selectRows.push([{ name: "Ana" }]);
    selectRows.push([{ id: "bk_existente", scheduledAt: new Date("2026-08-06T10:00:00.000Z") }]);

    const promise = createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_1",
      startUtc: SLOT,
      source: "ai",
      requireOffer: false,
    });
    await expect(promise).rejects.toBeInstanceOf(BookingError);
    await promise.catch((err) => expect(err.code).toBe("ambiguous"));
    expect(inserted).toHaveLength(0);
  });

  it("el operador sí puede crear una segunda cita con permitirAdicional", async () => {
    const { createSessionBooking } = await import("@/server/agenda/service");
    selectRows.push([{ contactId: "ct_1", isTest: false }]);
    selectRows.push([{ name: "Ana" }]);
    selectRows.push([{ id: "bk_existente", scheduledAt: new Date("2026-08-06T10:00:00.000Z") }]); // existe, pero no bloquea al operador
    selectRows.push([{ id: "ld_1" }]);

    await createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_1",
      startUtc: SLOT,
      source: "manual",
      requireOffer: false,
      permitirAdicional: true,
    });
    expect(inserted).toHaveLength(1);
  });
});
