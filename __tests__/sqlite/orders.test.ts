import { afterEach, describe, expect, test } from "vitest";

import {
  caught,
  DAY,
  fieldsOf,
  kurus,
  lira,
  openWorld,
  units,
} from "../support/world";
import type { World, WorldOptions } from "../support/world";

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const OBJECT = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71";
const OTHER = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c72";
const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79";

describe("work order types", () => {
  test("saved with their defaults, listed in Turkish order, changed, refused", () => {
    const w = open();
    expect(w.workshopType).toMatchObject({
      code: "BAKIM",
      stageSet: null,
      formTemplateRef: null,
      defaultDurationMin: null,
      coverageRequired: false,
      workshop: true,
      multiObject: false,
      multiPart: false,
      active: true,
    });
    const cam = w.service.saveType({
      code: " ÇAM ",
      name: "Çamurluk",
      stageSet: "kaporta",
      formTemplateRef: "form.kabul",
      defaultDurationMin: 90,
      coverageRequired: true,
      multiObject: true,
      multiPart: true,
      active: false,
    });
    expect(cam).toMatchObject({
      code: "ÇAM",
      stageSet: "kaporta",
      active: false,
    });
    expect(w.service.listTypes().map((t) => t.name)).toEqual([
      "Çamurluk",
      "Periyodik bakım",
      "Yerinde servis",
    ]);
    expect(w.service.listTypes({ activeOnly: true })).toHaveLength(2);
    // The same name: by code.
    w.service.saveType({ code: "ÇB", name: "Çamurluk" });
    expect(
      w.service
        .listTypes()
        .slice(0, 2)
        .map((t) => t.code)
    ).toEqual(["ÇAM", "ÇB"]);
    expect(w.service.getType({ id: cam.id })?.code).toBe("ÇAM");
    expect(w.service.getType({ id: UNKNOWN })).toBeNull();
    expect(w.service.getType({ id: 7 as never })).toBeNull();
    // The same code, folded, is taken.
    expect(
      fieldsOf(() => w.service.saveType({ code: "bakım", name: "x" }))
    ).toEqual(["code"]);
    expect(
      fieldsOf(() =>
        w.service.saveType({
          code: "",
          name: " ",
          stageSet: 5 as never,
          defaultDurationMin: -1,
          workshop: "yes" as never,
        })
      )
    ).toEqual(["code", "name", "stageSet", "defaultDurationMin", "workshop"]);
    expect(
      caught(() =>
        w.service.saveType({ id: UNKNOWN, version: 1, code: "X", name: "X" })
      )
    ).toMatchObject({ code: "NOT_FOUND", details: { reason: "notFound" } });
    const renamed = w.service.saveType({
      id: cam.id,
      version: cam.version,
      code: "ÇAM",
      name: "Çamurluk onarımı",
      stageSet: null,
    });
    expect(renamed).toMatchObject({ name: "Çamurluk onarımı", stageSet: null });
    expect(() => w.service.saveType(null as never)).toThrow(TypeError);
  });

  test("the flow of a type in use does not change; a used type is not removed", () => {
    const w = open();
    const wo = w.order();
    const t = w.workshopType;
    expect(
      caught(() =>
        w.service.saveType({
          id: t.id,
          version: t.version,
          code: t.code,
          name: t.name,
          workshop: false,
        })
      )
    ).toMatchObject({
      code: "BLOCKED",
      details: { reason: "typeFlowInUse", count: 1 },
    });
    expect(
      caught(() =>
        w.service.saveType({
          id: t.id,
          version: t.version,
          code: t.code,
          name: t.name,
          stageSet: "yeni",
        })
      )
    ).toMatchObject({ details: { reason: "typeFlowInUse" } });
    // The same flag is no change.
    const same = w.service.saveType({
      id: t.id,
      version: t.version,
      code: t.code,
      name: "Bakım",
      workshop: true,
    });
    expect(
      caught(() => w.service.removeType({ id: t.id, version: same.version }))
    ).toMatchObject({
      code: "BLOCKED",
      details: { reason: "typeInUse", count: 1 },
    });
    // A cancelled or closed order no longer holds the flow.
    w.step(wo.id, "cancel", "Vazgeçildi");
    const flowChanged = w.service.saveType({
      id: t.id,
      version: same.version,
      code: t.code,
      name: t.name,
      workshop: false,
    });
    expect(flowChanged.workshop).toBe(false);
    const spare = w.service.saveType({ code: "YEDEK", name: "Yedek" });
    w.service.removeType({ id: spare.id, version: spare.version });
    expect(w.service.getType({ id: spare.id })).toBeNull();
    expect(
      caught(() => w.service.removeType({ id: spare.id, version: 1 }))
    ).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("creating a work order", () => {
  test("the series number, the company's day, the flow's first state, the event", () => {
    const w = open({ numbering: { prefix: "SRV", width: 4 } });
    const first = w.order({
      complaint: "Fren sesi",
      complaintCategory: "fren",
      objectType: "asset.object",
      objectId: OBJECT,
      originType: "service.request",
      originId: UNKNOWN,
      plannedStart: "2026-12-14T09:00",
      plannedEnd: "2026-12-14T11:30",
      note: "Not",
      finding: "",
      workDone: "",
      reason: "Telefonla geldi",
    });
    expect(first).toMatchObject({
      code: "SRV0001",
      status: "open",
      stage: null,
      currency: "TRY",
      openedOn: "2026-12-12",
      completedOn: null,
      complaintCategory: "fren",
      objectType: "asset.object",
      originType: "service.request",
      plannedStart: "2026-12-14T09:00",
      returnJob: false,
    });
    expect(w.order().code).toBe("SRV0002");
    expect(w.service.getTotal({ workOrderId: first.id })).toMatchObject({
      lineCount: 0,
      net: 0,
    });
    expect(w.events).toContainEqual({
      type: "workorder.work_order.saved",
      workOrderId: first.id,
      created: true,
    });
    expect(w.events).toContainEqual(
      expect.objectContaining({
        type: "workorder.work_order.transitioned",
        workOrderId: first.id,
        from: null,
        to: "open",
        transition: null,
        reason: "Telefonla geldi",
      })
    );
    // A number given by hand, an import's state and day.
    const imported = w.order({
      code: "ESKI-1",
      state: "in_progress",
      openedOn: "2026-01-05",
      currency: "EUR",
    });
    expect(imported).toMatchObject({
      code: "ESKI-1",
      status: "in_progress",
      openedOn: "2026-01-05",
      currency: "EUR",
    });
    expect(fieldsOf(() => w.order({ code: "eski-1" }))).toEqual(["code"]);
  });

  test("the default day is the company's in its time zone", () => {
    const w = open();
    // 12 December 2026 09:00 UTC is 12:00 in Istanbul; 22:00 UTC is already the 13th there.
    w.advance(13 * 3_600_000);
    expect(w.order().openedOn).toBe("2026-12-13");
    w.advance(DAY);
    expect(w.order().openedOn).toBe("2026-12-14");
  });

  test("refusals: the type, the accounts, the pairs, the plan, the coverage", () => {
    const w = open();
    const inactive = w.service.saveType({
      code: "ESKI",
      name: "Eski",
      active: false,
    });
    expect(fieldsOf(() => w.service.createWorkOrder({} as never))).toEqual([
      "typeId",
    ]);
    expect(
      fieldsOf(() => w.service.createWorkOrder({ typeId: UNKNOWN }))
    ).toEqual(["typeId"]);
    expect(fieldsOf(() => w.service.createWorkOrder({ typeId: "x" }))).toEqual([
      "typeId",
    ]);
    expect(
      fieldsOf(() => w.service.createWorkOrder({ typeId: inactive.id }))
    ).toEqual(["typeId"]);
    expect(
      fieldsOf(() =>
        w.order({
          customerAccountId: UNKNOWN,
          locationId: "x",
          objectType: "asset.object",
          parentId: UNKNOWN,
          complaint: 5,
          complaintCategory: "x".repeat(101),
          plannedStart: "2026-12-14 09:00",
          plannedEnd: "2026-02-30T10:00",
          currency: "XXX",
          originType: "Talep",
          originId: "x",
          openedOn: "2026-13-01",
          state: "unknown",
          reason: 1,
          code: "",
        })
      )
    ).toEqual([
      "customerAccountId",
      "locationId",
      "objectType",
      "parentId",
      "complaint",
      "complaintCategory",
      "plannedStart",
      "plannedEnd",
      "code",
      "currency",
      "originType",
      "originId",
      "openedOn",
      "state",
      "reason",
    ]);
    expect(
      fieldsOf(() =>
        w.order({ objectType: null, objectId: OBJECT, plannedStart: null })
      )
    ).toEqual(["objectType"]);
    expect(
      fieldsOf(() =>
        w.order({
          plannedStart: "2026-12-14T11:00",
          plannedEnd: "2026-12-14T10:00",
        })
      )
    ).toEqual(["plannedEnd"]);
    const required = w.service.saveType({
      code: "SIG",
      name: "Sigorta",
      coverageRequired: true,
    });
    expect(
      fieldsOf(() =>
        w.service.createWorkOrder({
          typeId: required.id,
          customerAccountId: w.customer,
        })
      )
    ).toEqual(["coverage"]);
    expect(
      fieldsOf(() =>
        w.order({
          coverage: {
            type: "insurance",
            payerAccountId: UNKNOWN,
            capAmount: -1,
            deductible: 1.5,
            reference: "x".repeat(101),
            note: 3,
          },
        })
      )
    ).toEqual([
      "coverage.payerAccountId",
      "coverage.capAmount",
      "coverage.deductible",
      "coverage.reference",
      "coverage.note",
    ]);
    expect(fieldsOf(() => w.order({ coverage: {} }))).toEqual([
      "coverage.type",
    ]);
    expect(fieldsOf(() => w.order({ coverage: { type: "fleet" } }))).toEqual([
      "coverage.payerAccountId",
    ]);
    expect(
      fieldsOf(() =>
        w.order({ coverage: { type: "insurance", payerAccountId: null } })
      )
    ).toEqual(["coverage.payerAccountId"]);
    expect(fieldsOf(() => w.order({ coverage: { type: "gift" } }))).toEqual([
      "coverage.type",
    ]);
    expect(
      fieldsOf(() => w.order({ coverage: { type: "free_revisit" } }))
    ).toEqual(["parentId"]);
    expect(() => w.service.createWorkOrder(undefined as never)).toThrow(
      TypeError
    );
  });

  test("with its coverage, its location and its parent", () => {
    const w = open();
    const contactId = w.party.accounts.get(w.customer as never)
      ?.contactId as string;
    const place = w.party.addresses.save({
      contactId: contactId as never,
      label: "Depo",
      address: "Organize Sanayi",
    });
    const parent = w.order();
    const child = w.order({
      parentId: parent.id,
      locationId: place.id,
      coverage: {
        type: "insurance",
        payerAccountId: w.insurer,
        capAmount: kurus(5000),
        deductible: kurus(500),
        reference: "HSR-1",
        note: "Eksper",
      },
    });
    expect(child).toMatchObject({ parentId: parent.id, locationId: place.id });
    expect(w.service.getCoverage({ workOrderId: child.id })).toMatchObject({
      type: "insurance",
      payerAccountId: w.insurer,
      capAmount: 500_000,
      deductible: 50_000,
      currency: "TRY",
      reference: "HSR-1",
      note: "Eksper",
    });
    expect(w.service.getCoverage({ workOrderId: parent.id })).toBeNull();
    expect(w.service.listChildren({ id: parent.id }).map((o) => o.id)).toEqual([
      child.id,
    ]);
    expect(w.service.listChildren({ id: 5 as never })).toEqual([]);
  });

  test("a location is a live address of the customer's card", () => {
    const w = open();
    const own = w.party.addresses.save({
      contactId: w.party.accounts.get(w.customer as never)?.contactId as never,
      label: "Ev",
      address: "Bostanlı",
    });
    const other = w.party.addresses.save({
      contactId: w.party.accounts.get(w.insurer as never)?.contactId as never,
      label: "Merkez",
      address: "Levent",
    });
    expect(caught(() => w.order({ locationId: UNKNOWN }))).toMatchObject({
      code: "INVALID",
      fields: [{ field: "locationId", message: "Adres bulunamadı." }],
    });
    expect(fieldsOf(() => w.order({ locationId: other.id }))).toEqual([
      "locationId",
    ]);
    // Without a customer, any live address; a removed one is unknown.
    expect(
      w.service.createWorkOrder({
        typeId: w.workshopType.id,
        locationId: own.id,
      }).locationId
    ).toBe(own.id);
    expect(
      w.order({ customerAccountId: null, locationId: other.id }).locationId
    ).toBe(other.id);
    const wo = w.order({ locationId: own.id });
    // Another customer whose card the location is not on is refused; with its own, it is taken.
    expect(
      fieldsOf(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: wo.version,
          customerAccountId: w.insurer,
        })
      )
    ).toEqual(["locationId"]);
    const moved = w.service.updateWorkOrder({
      id: wo.id,
      version: wo.version,
      customerAccountId: w.insurer,
      locationId: other.id,
    });
    expect(moved.locationId).toBe(other.id);
    const cleared = w.service.updateWorkOrder({
      id: wo.id,
      version: moved.version,
      locationId: null,
    });
    expect(cleared.locationId).toBeNull();
    w.party.addresses.remove(own.id, own.version);
    expect(fieldsOf(() => w.order({ locationId: own.id }))).toEqual([
      "locationId",
    ]);
  });
});

describe("changing and removing a work order", () => {
  test("takes another type of its own flow, an open one only", () => {
    const w = open();
    const saved = (code: string, more = {}) =>
      w.service.saveType({ code, name: code, workshop: true, ...more }).id;
    const wo = w.service.createWorkOrder({ typeId: w.workshopType.id });
    const change = (typeId: string) =>
      w.service.updateWorkOrder({
        id: wo.id,
        version: w.service.getWorkOrder({ id: wo.id })?.version as number,
        typeId,
      });
    const refused = (typeId: string): unknown => {
      expect(fieldsOf(() => change(typeId))).toEqual(["typeId"]);
      return (caught(() => change(typeId)) as { fields: { message: string }[] })
        .fields[0]?.message;
    };
    expect(refused(UNKNOWN)).toBe("İş emri türü bulunamadı.");
    expect(refused(saved("PASİF", { active: false }))).toContain("pasif");
    expect(refused(w.fieldType.id)).toContain("aynı işleyişteki");
    expect(refused(saved("GARANTİ", { coverageRequired: true }))).toContain(
      "kapsam bilgisi"
    );
    const motor = saved("MOTOR");
    expect(change(motor).typeId).toBe(motor);
    expect(change(motor).typeId).toBe(motor);
    // A stage belongs to its type's set: another set starts without one.
    expect(change(saved("BOYA", { stageSet: "kaporta" }))).toMatchObject({
      stage: null,
      status: "open",
    });
  });

  test("fields, the parent tree, the currency with its coverage", () => {
    const w = open();
    const parent = w.order();
    const wo = w.order({ coverage: { type: "paid" } });
    const changed = w.service.updateWorkOrder({
      id: wo.id,
      version: wo.version,
      complaint: "Titreşim",
      finding: "Rot",
      workDone: "Rot ayarı",
      parentId: parent.id,
      currency: "EUR",
      plannedEnd: "2026-12-20T10:00",
    });
    expect(changed).toMatchObject({
      complaint: "Titreşim",
      finding: "Rot",
      workDone: "Rot ayarı",
      currency: "EUR",
    });
    expect(w.service.getCoverage({ workOrderId: wo.id })?.currency).toBe("EUR");
    expect(w.service.getTotal({ workOrderId: wo.id })?.currency).toBe("EUR");
    expect(w.events).toContainEqual({
      type: "workorder.work_order.saved",
      workOrderId: wo.id,
      created: false,
    });
    // A parent under its own child is a cycle; the plan keeps its order.
    expect(
      fieldsOf(() =>
        w.service.updateWorkOrder({
          id: parent.id,
          version: parent.version,
          parentId: wo.id,
        })
      )
    ).toEqual(["parentId"]);
    expect(
      fieldsOf(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: changed.version,
          plannedStart: "2026-12-21T10:00",
        })
      )
    ).toEqual(["plannedEnd"]);
    // An order without a coverage changes its currency alone.
    const bare = w.service.updateWorkOrder({
      id: parent.id,
      version: parent.version,
      currency: "USD",
    });
    expect(bare.currency).toBe("USD");
    // The same currency is no change; another one is refused once a line is there.
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
    });
    const same = w.service.updateWorkOrder({
      id: wo.id,
      version: changed.version,
      currency: "EUR",
    });
    expect(
      fieldsOf(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: same.version,
          currency: "TRY",
        })
      )
    ).toEqual(["currency"]);
    expect(
      caught(() => w.service.updateWorkOrder({ id: UNKNOWN, version: 1 }))
    ).toMatchObject({ code: "NOT_FOUND" });
  });

  test("a locked order refuses changes (WRONG_STATUS, locked)", () => {
    const w = open();
    const wo = w.order();
    w.step(wo.id, "start");
    const done = w.step(wo.id, "complete");
    expect(
      caught(() =>
        w.service.updateWorkOrder({
          id: wo.id,
          version: done.version,
          note: "x",
        })
      )
    ).toMatchObject({
      name: "WorkOrderError",
      code: "WRONG_STATUS",
      message:
        "İş emri Tamamlandı durumunda ve kilitli. Değiştirmek için yönetici gerekçeyle yeniden açmalı.",
      details: { reason: "locked", state: "completed" },
    });
  });

  test("only an open or cancelled order is removed, with its lines, coverage and total", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 2, 100);
    const wo = w.order({ coverage: { type: "paid" } });
    w.part(wo.id, balata, 2);
    expect(w.reserved(balata)).toBe(units(2));
    expect(
      caught(() => w.service.removeWorkOrder({ id: wo.id, version: 99 }))
    ).toMatchObject({
      name: "DataError",
      code: "VERSION_CONFLICT",
      details: { currentVersion: wo.version },
    });
    w.service.removeWorkOrder({ id: wo.id, version: wo.version });
    expect(w.service.getWorkOrder({ id: wo.id })).toBeNull();
    expect(w.reserved(balata)).toBe(0);
    expect(w.service.getTotal({ workOrderId: wo.id })).toBeNull();
    expect(w.service.getCoverage({ workOrderId: wo.id })).toBeNull();
    const planned = w.order();
    const after = w.step(planned.id, "plan");
    expect(
      caught(() =>
        w.service.removeWorkOrder({ id: planned.id, version: after.version })
      )
    ).toMatchObject({
      code: "WRONG_STATUS",
      message:
        "Planlandı durumundaki iş emri silinemez; yalnız açık ya da iptal edilmiş iş emri silinir.",
      details: { reason: "removeState", state: "planned" },
    });
    const cancelled = w.step(planned.id, "cancel", "Vazgeçti");
    w.service.removeWorkOrder({ id: planned.id, version: cancelled.version });
    expect(w.service.getWorkOrder({ id: planned.id })).toBeNull();
  });
});

describe("the coverage", () => {
  test("added, replaced and removed; a required one stays", () => {
    const w = open();
    const fleetParent = w.account("Filo A.Ş.");
    const wo = w.order();
    const added = w.service.saveCoverage({
      workOrderId: wo.id,
      type: "fleet",
      payerAccountId: fleetParent,
      capAmount: kurus(1000),
    });
    expect(added).toMatchObject({
      type: "fleet",
      payerAccountId: fleetParent,
      capAmount: 100_000,
      deductible: null,
      reference: "",
    });
    const replaced = w.service.saveCoverage({
      workOrderId: wo.id,
      version: added.version,
      type: "warranty",
      payerAccountId: null,
      capAmount: null,
    });
    expect(replaced).toMatchObject({ type: "warranty", payerAccountId: null });
    expect(
      fieldsOf(() =>
        w.service.saveCoverage({ workOrderId: wo.id, type: "insurance" })
      )
    ).toEqual(["payerAccountId"]);
    w.service.removeCoverage({ id: replaced.id, version: replaced.version });
    expect(w.service.getCoverage({ workOrderId: wo.id })).toBeNull();
    expect(
      caught(() => w.service.removeCoverage({ id: replaced.id, version: 3 }))
    ).toMatchObject({ code: "NOT_FOUND" });
    const required = w.service.saveType({
      code: "SOZ",
      name: "Sözleşme",
      coverageRequired: true,
    });
    const contract = w.service.createWorkOrder({
      typeId: required.id,
      customerAccountId: w.customer,
      coverage: { type: "contract", reference: "SZ-9" },
    });
    const kept = w.service.getCoverage({ workOrderId: contract.id });
    expect(
      caught(() =>
        w.service.removeCoverage({
          id: kept?.id as string,
          version: kept?.version as number,
        })
      )
    ).toMatchObject({
      code: "INVALID",
      fields: [{ field: "coverage" }],
      details: { reason: "invalid" },
    });
    expect(
      caught(() =>
        w.service.saveCoverage({ workOrderId: UNKNOWN, type: "paid" })
      )
    ).toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("repeat faults and return jobs", () => {
  const completed = (w: World, extra: Record<string, unknown> = {}) => {
    const wo = w.order({
      objectType: "asset.object",
      objectId: OBJECT,
      complaintCategory: "fren",
      ...extra,
    });
    w.step(wo.id, "start");
    return w.step(wo.id, "complete");
  };

  test("an earlier completed order of the same object with a shared key, in the window", () => {
    const w = open({ repeatWindowDays: () => 30 });
    const balata = w.product("BALATA");
    w.receive(balata, 5, 100);
    const early = w.order({ objectType: "asset.object", objectId: OBJECT });
    w.part(early.id, balata, 1);
    w.step(early.id, "start");
    w.step(early.id, "complete");
    const byCategory = completed(w);
    completed(w, { complaintCategory: "motor" });
    completed(w, { objectId: OTHER });
    const now = w.order({
      objectType: "asset.object",
      objectId: OBJECT,
      complaintCategory: "fren",
    });
    w.part(now.id, balata, 1);
    expect(w.service.findRepeats({ id: now.id })).toEqual([
      expect.objectContaining({
        workOrderId: byCategory.id,
        completedOn: "2026-12-12",
        days: 0,
        keys: ["category:fren"],
      }),
      expect.objectContaining({
        workOrderId: early.id,
        keys: [`item:product.variant:${balata}`],
      }),
    ]);
    // Outside the window, no object, no keys: nothing.
    const late = w.order({
      objectType: "asset.object",
      objectId: OBJECT,
      complaintCategory: "fren",
      openedOn: "2027-02-01",
    });
    expect(w.service.findRepeats({ id: late.id })).toEqual([]);
    expect(w.service.findRepeats({ id: w.order().id })).toEqual([]);
    const keyless = w.order({ objectType: "asset.object", objectId: OBJECT });
    expect(w.service.findRepeats({ id: keyless.id })).toEqual([]);
  });

  test("a sector's keys replace the default ones", () => {
    const w = open({
      hooks: {
        repeatKeys: ({ workOrder }) => [`complaint:${workOrder.complaint}`],
      },
    });
    const first = completed(w, { complaint: "Klima soğutmuyor" });
    const second = w.order({
      objectType: "asset.object",
      objectId: OBJECT,
      complaint: "Klima soğutmuyor",
    });
    expect(
      w.service.findRepeats({ id: second.id }).map((m) => m.workOrderId)
    ).toEqual([first.id]);
  });

  test("the link, the return job and their refusals", () => {
    const w = open();
    const first = completed(w);
    const second = w.order({ objectType: "asset.object", objectId: OBJECT });
    expect(
      fieldsOf(() =>
        w.service.confirmReturnJob({
          id: second.id,
          version: second.version,
          returnJob: true,
        })
      )
    ).toEqual(["returnJob"]);
    expect(
      fieldsOf(() =>
        w.service.confirmReturnJob({
          id: second.id,
          version: second.version,
        } as never)
      )
    ).toEqual(["returnJob"]);
    for (const [target, field] of [
      [second.id, "repeatOfId"],
      [UNKNOWN, "repeatOfId"],
      ["x", "repeatOfId"],
    ] as const)
      expect(
        fieldsOf(() =>
          w.service.linkRepeat({
            id: second.id,
            version: second.version,
            repeatOfId: target,
          })
        )
      ).toEqual([field]);
    const elsewhere = w.order({ objectType: "asset.object", objectId: OTHER });
    expect(
      fieldsOf(() =>
        w.service.linkRepeat({
          id: elsewhere.id,
          version: elsewhere.version,
          repeatOfId: first.id,
        })
      )
    ).toEqual(["repeatOfId"]);
    const loose = w.order();
    expect(
      fieldsOf(() =>
        w.service.linkRepeat({
          id: loose.id,
          version: loose.version,
          repeatOfId: first.id,
        })
      )
    ).toEqual(["repeatOfId"]);
    const linked = w.service.linkRepeat({
      id: second.id,
      version: second.version,
      repeatOfId: first.id,
    });
    expect(linked.repeatOfId).toBe(first.id);
    const confirmed = w.service.confirmReturnJob({
      id: second.id,
      version: linked.version,
      returnJob: true,
    });
    expect(confirmed.returnJob).toBe(true);
    expect(confirmed.returnConfirmedAt).not.toBeNull();
    const withdrawn = w.service.confirmReturnJob({
      id: second.id,
      version: confirmed.version,
      returnJob: false,
    });
    expect(withdrawn).toMatchObject({
      returnJob: false,
      returnConfirmedAt: null,
    });
    const again = w.service.confirmReturnJob({
      id: second.id,
      version: withdrawn.version,
      returnJob: true,
    });
    // Clearing the link clears the return job with it.
    const cleared = w.service.linkRepeat({
      id: second.id,
      version: again.version,
      repeatOfId: null,
    });
    expect(cleared).toMatchObject({
      repeatOfId: null,
      returnJob: false,
      returnConfirmedAt: null,
    });
  });
});

describe("the lists", () => {
  test("work orders by state, type, customer, object, parent, words and days", () => {
    const w = open();
    const a = w.order({
      complaint: "Fren balatası sesi",
      objectType: "asset.object",
      objectId: OBJECT,
    });
    const b = w.service.createWorkOrder({
      typeId: w.fieldType.id,
      customerAccountId: w.insurer,
      parentId: a.id,
      openedOn: "2026-11-01",
    });
    w.service.addLine({
      workOrderId: a.id,
      kind: "labour",
      quantity: units(1),
      unitPrice: lira(100),
      vatRate: 2000,
    });
    w.step(b.id, "cancel", "Vazgeçti");
    const list = w.service.listWorkOrders();
    expect(list.total).toBe(2);
    expect(list.rows[0]).toMatchObject({
      id: a.id,
      typeName: "Periyodik bakım",
      net: kurus(100),
      gross: kurus(120),
    });
    const ids = (query: Parameters<World["service"]["listWorkOrders"]>[0]) =>
      w.service.listWorkOrders(query).rows.map((row) => row.id);
    expect(ids({ status: "cancelled" })).toEqual([b.id]);
    expect(ids({ status: ["open", "cancelled"] })).toEqual([a.id, b.id]);
    expect(ids({ status: [] })).toEqual([a.id, b.id]);
    expect(ids({ openOnly: true })).toEqual([a.id]);
    expect(ids({ typeId: w.fieldType.id })).toEqual([b.id]);
    expect(ids({ customerAccountId: w.customer })).toEqual([a.id]);
    expect(ids({ objectType: "asset.object", objectId: OBJECT })).toEqual([
      a.id,
    ]);
    expect(ids({ parentId: a.id })).toEqual([b.id]);
    expect(ids({ search: "bal" })).toEqual([a.id]);
    expect(ids({ search: "alata" })).toEqual([]);
    expect(ids({ openedFrom: "2026-12-01" })).toEqual([a.id]);
    expect(ids({ openedTo: "2026-11-30" })).toEqual([b.id]);
    expect(w.service.listWorkOrders({ limit: 1, offset: 1 })).toMatchObject({
      total: 2,
      rows: [{ id: b.id }],
    });
    expect(
      w.service.listWorkOrders({ limit: 0, offset: -5 }).rows
    ).toHaveLength(1);
    expect(() => w.service.listWorkOrders(null as never)).toThrow(TypeError);
  });
});
