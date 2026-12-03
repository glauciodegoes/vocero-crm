import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Ramo de conflicto del motor de agenda. Antes de crear o mover una reunión en
 * el proveedor, el motor consulta el calendario del dueño:
 *  - al CREAR: con conflicto no se crea el evento; la cita queda con enlace pendiente.
 *  - si la consulta FALLA: se crea igual (la base es la verdad).
 *  - al REAGENDAR: con conflicto se rechaza ANTES de tocar la base.
 */

const settings = {
  weeklyHours: { wed: [{ start: "09:00", end: "18:00" }] },
  slotMinutes: 30,
  bufferMinutes: 0,
  minNoticeHours: 0,
  maxDaysAhead: 7,
  timezone: "America/Mexico_City",
  connector: "google" as const,
  meetingLink: null,
};

const SLOT = "2026-08-05T15:00:00.000Z";
const NUEVO_SLOT = "2026-08-05T16:00:00.000Z";

const createMeeting = vi.fn(async () => ({ externalId: "evt_nuevo", joinUrl: "https://meet.test/x" }));
const updateMeeting = vi.fn(async () => {});
const deleteMeeting = vi.fn(async () => {});
const hayConflicto = vi.fn(async (_s: string, _d: number, _ignorar?: string | null) => false);
const bindConnector = vi.fn(async () => ({
  id: "google",
  createMeeting,
  updateMeeting,
  deleteMeeting,
  testConnection: async () => ({ ok: true }),
  hayConflicto,
}));

/** Mock de transacción: la misma instancia actúa como `tx`. */
function withTx<T extends Record<string, unknown>>(d: T): T & { transaction: (fn: (t: T) => unknown) => unknown; execute: (q?: unknown) => Promise<unknown[]> } {
  const out = d as T & { transaction: (fn: (t: T) => unknown) => unknown; execute: (q?: unknown) => Promise<unknown[]> };
  out.transaction = (fn) => fn(out);
  out.execute = async (q?: unknown) => { executed.push(q); return []; };
  return out;
}
const executed: unknown[] = [];

vi.mock("@/server/agenda/settings", () => ({ getSettings: async () => settings }));
vi.mock("@/server/agenda/availability", () => ({
  findSlot: async (_org: string, startUtc: string) => ({ startUtc, endUtc: "…", label: "x" }),
  computeAvailability: async () => [],
}));
vi.mock("@/server/agenda/offers", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/agenda/offers")>();
  return {
    ...original,
    getOffers: async () => [{ startUtc: SLOT, label: "x" }],
    replaceOffers: async () => {},
    clearOffers: async () => {},
  };
});
vi.mock("@/server/agenda/connectors", () => ({
  bindConnector,
  markConnectorAuthError: async () => {},
}));
vi.mock("@/server/leads/stage-history", () => ({ moveLeadToStage: async () => ({ ok: true }) }));
vi.mock("@/server/events/bus", () => ({ publish: () => {} }));

const selectRows: unknown[][] = [];
let updates: Record<string, unknown>[] = [];
let inserts = 0;
/** Cuántas sentencias (trava) se habían ejecutado cuando se insertó la cita. */
let lockAtInsert = -1;
/** Hace fallar la próxima escritura de la base (simula caída tras un efecto externo). */
let failNextWrite = false;

function chain(rows: unknown[]) {
  const c: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "leftJoin"]) c[m] = () => c;
  c.limit = () => Promise.resolve(rows);
  return c;
}

vi.mock("@/lib/db", () => ({
  getDb: () => withTx({
    select: () => chain(selectRows.shift() ?? []),
    insert: () => ({
      values: (v: Record<string, unknown>) => ({
        returning: () => {
          inserts += 1;
          lockAtInsert = executed.length;
          return Promise.resolve([{ ...v, scheduledAt: new Date(SLOT), externalRef: null, linkPending: false }]);
        },
      }),
    }),
    update: () => ({
      set: (v: Record<string, unknown>) => {
        // Se registra al fijar los valores: hay updates sin .returning().
        updates.push(v);
        return {
          where: () => {
            if (failNextWrite) {
              failNextWrite = false;
              return Promise.reject(new Error("base caída"));
            }
            return Object.assign(Promise.resolve(undefined), {
              returning: () => Promise.resolve([{ ...CITA_EXISTENTE, ...v }]),
            });
          },
        };
      },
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

const CITA_EXISTENTE = {
  id: "bk_1",
  organizationId: "org_1",
  scheduledAt: new Date(SLOT),
  durationMinutes: 30,
  status: "agendada",
  isTest: false,
  connector: "google",
  externalRef: "evt_1",
  meetingLink: "https://meet.test/x",
  linkPending: false,
  notes: null,
  contactId: "ct_1",
  kind: "session",
};

beforeEach(() => {
  selectRows.length = 0;
  updates = [];
  inserts = 0;
  executed.length = 0;
  lockAtInsert = -1;
  failNextWrite = false;
  createMeeting.mockClear();
  updateMeeting.mockClear();
  updateMeeting.mockImplementation(async () => {});
  deleteMeeting.mockReset();
  deleteMeeting.mockImplementation(async () => {});
  hayConflicto.mockReset();
  hayConflicto.mockResolvedValue(false);
  bindConnector.mockClear();
});

async function reservarNueva() {
  const { createSessionBooking } = await import("@/server/agenda/service");
  selectRows.push([{ contactId: "ct_1", isTest: false }]);
  selectRows.push([{ name: "Cliente real" }]);
  selectRows.push([]);
  return createSessionBooking({
    organizationId: "org_1",
    conversationId: "cv_real",
    startUtc: SLOT,
    source: "ai",
    requireOffer: true,
  });
}

describe("motor de agenda: conflicto en el calendario del dueño", () => {
  it("al crear, con conflicto NO se crea el evento y la cita queda con enlace pendiente", async () => {
    hayConflicto.mockResolvedValueOnce(true);
    await reservarNueva();
    expect(hayConflicto).toHaveBeenCalledWith(SLOT, 30, null);
    expect(createMeeting).not.toHaveBeenCalled();
    const entrega = updates.find((u) => "linkPending" in u);
    expect(entrega).toMatchObject({ externalRef: null, meetingLink: null, linkPending: true });
  });

  it("al crear, sin conflicto, sí se crea el evento", async () => {
    await reservarNueva();
    expect(createMeeting).toHaveBeenCalledOnce();
  });

  it("si la consulta de disponibilidad falla, NO se crea el evento ni se confirma enlace", async () => {
    hayConflicto.mockRejectedValueOnce(new Error("Google caído"));
    await reservarNueva();
    expect(createMeeting).not.toHaveBeenCalled();
    const entrega = updates.find((u) => "linkPending" in u);
    expect(entrega).toMatchObject({ meetingLink: null, linkPending: true });
  });

  it("al reagendar con conflicto se rechaza ANTES de tocar la base ni el proveedor", async () => {
    const { rescheduleBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    hayConflicto.mockResolvedValueOnce(true);

    await expect(
      rescheduleBooking({ organizationId: "org_1", bookingId: "bk_1", startUtc: NUEVO_SLOT })
    ).rejects.toSatisfy((e: unknown) => e instanceof BookingError && e.code === "calendar_conflict");

    expect(updates).toHaveLength(0);
    expect(updateMeeting).not.toHaveBeenCalled();
  });

  it("al reagendar, la consulta ignora la propia reunión y, sin conflicto, mueve en la base y en el proveedor", async () => {
    const { rescheduleBooking } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);

    await rescheduleBooking({ organizationId: "org_1", bookingId: "bk_1", startUtc: NUEVO_SLOT });

    expect(hayConflicto).toHaveBeenCalledWith(NUEVO_SLOT, 30, "evt_1");
    expect(updates.length).toBeGreaterThan(0);
    expect(updateMeeting).toHaveBeenCalledOnce();
  });

  it("reagendar con la agenda no verificada se rechaza sin tocar base ni proveedor", async () => {
    const { rescheduleBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    hayConflicto.mockRejectedValueOnce(new Error("timeout"));
    await expect(
      rescheduleBooking({ organizationId: "org_1", bookingId: "bk_1", startUtc: NUEVO_SLOT })
    ).rejects.toSatisfy((e: unknown) => e instanceof BookingError && e.code === "calendar_unavailable");
    expect(updates).toHaveLength(0);
    expect(updateMeeting).not.toHaveBeenCalled();
  });

  it("si el proveedor no puede mover el evento, la base conserva el horario original", async () => {
    const { rescheduleBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    updateMeeting.mockRejectedValueOnce(new Error("Google 503"));
    await expect(
      rescheduleBooking({ organizationId: "org_1", bookingId: "bk_1", startUtc: NUEVO_SLOT })
    ).rejects.toSatisfy((e: unknown) => e instanceof BookingError && e.code === "calendar_unavailable");
    expect(updates).toHaveLength(0);
  });

  it("cancelar: si el proveedor no borra el evento, la cita sigue activa", async () => {
    const { cancelBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    deleteMeeting.mockRejectedValueOnce(new Error("Google 500"));
    await expect(
      cancelBooking({ organizationId: "org_1", bookingId: "bk_1" })
    ).rejects.toSatisfy((e: unknown) => e instanceof BookingError && e.code === "calendar_unavailable");
    expect(updates.some((u) => u.status === "cancelada")).toBe(false);
  });

  it("cancelar: con el evento borrado, la cita queda cancelada", async () => {
    const { cancelBooking } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    await cancelBooking({ organizationId: "org_1", bookingId: "bk_1" });
    expect(deleteMeeting).toHaveBeenCalledWith("evt_1");
    expect(updates.some((u) => u.status === "cancelada")).toBe(true);
  });

  it("la trava por contacto se toma dentro de la transacción y antes de insertar", async () => {
    await reservarNueva();
    expect(executed.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(executed[0])).toContain("pg_advisory_xact_lock");
    expect(lockAtInsert).toBeGreaterThanOrEqual(1);
  });

  it("dos reservas del mismo contacto en horarios distintos: la segunda pide aclaración", async () => {
    const { createSessionBooking, BookingError } = await import("@/server/agenda/service");
    // La primera ya está en la base (cita activa en otro horario).
    selectRows.push([{ contactId: "ct_1", isTest: false }]);
    selectRows.push([{ name: "Cliente real" }]);
    selectRows.push([{ id: "bk_primera", scheduledAt: new Date("2026-08-05T18:00:00.000Z") }]);
    const promise = createSessionBooking({
      organizationId: "org_1",
      conversationId: "cv_real",
      startUtc: SLOT,
      source: "ai",
      requireOffer: true,
    });
    await expect(promise).rejects.toBeInstanceOf(BookingError);
    await promise.catch((e) => expect(e.code).toBe("ambiguous"));
    expect(inserts).toBe(0);
  });

  it("cancelar: si el evento se borra y la base falla, se informa y reintentar concilia", async () => {
    const { cancelBooking, BookingError } = await import("@/server/agenda/service");
    selectRows.push([CITA_EXISTENTE]);
    failNextWrite = true;
    await expect(
      cancelBooking({ organizationId: "org_1", bookingId: "bk_1" })
    ).rejects.toSatisfy((e: unknown) => e instanceof BookingError && e.code === "calendar_unavailable");
    expect(deleteMeeting).toHaveBeenCalledWith("evt_1");

    // Reintento: el borrado sigue siendo idempotente y la cita queda cancelada.
    selectRows.push([CITA_EXISTENTE]);
    await cancelBooking({ organizationId: "org_1", bookingId: "bk_1" });
    expect(updates.some((u) => u.status === "cancelada")).toBe(true);
  });
});
