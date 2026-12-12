import { afterEach, describe, expect, test } from "vitest";

import { createWorkOrderService } from "../../lib/sqlite";
import { kurus, lira, openWorld, units } from "../support/world";
import type { World, WorldOptions } from "../support/world";

// Engine contract E1 (the service engine doc §7.3) and the calls of its
// operation table: the external service line, the unit cost of a line the stock does not follow
// and profitability, the serial number of a line, the free revisit, the host's requirements.

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const refusal = (
  work: () => unknown
): {
  code?: string;
  message?: string;
  fields?: { field: string; message: string }[];
} => {
  try {
    work();
  } catch (error) {
    return error as { code?: string };
  }
  throw new Error("expected a refusal");
};
const fieldsOf = (work: () => unknown): string[] =>
  (refusal(work).fields ?? []).map((issue) => issue.field);

const OBJECT = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c71";
const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79";

const order = (w: World, currency?: string) =>
  w.service.createWorkOrder({
    typeId: w.workshopType.id,
    customerAccountId: w.customer,
    ...(currency === undefined ? {} : { currency }),
  });

describe("the external service line and the unit cost", () => {
  test("an outside workshop's bill charged on, apart in the total, with its cost", () => {
    const w = open();
    const wo = order(w);
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "external_service",
      description: "Enjektör test (dış servis)",
      quantity: units(1),
      unitPrice: lira(1000),
      unitCost: lira(750),
      vatRate: 2000,
    });
    expect(line).toMatchObject({
      kind: "external_service",
      unitCost: lira(750),
      serialNo: null,
      net: kurus(1000),
    });
    expect(w.service.getTotal({ workOrderId: wo.id })).toMatchObject({
      externalServiceNet: kurus(1000),
      serviceNet: 0,
      net: kurus(1000),
      vat: kurus(200),
    });
    expect(w.service.listLines({ workOrderId: wo.id })[0]).toMatchObject({
      unitCost: lira(750),
      stock: null,
    });
    w.service.removeLine({ id: line.id, version: line.version });
    expect(w.service.getTotal({ workOrderId: wo.id })?.externalServiceNet).toBe(
      0
    );
  });

  test("a unit cost goes on a line the stock does not follow, never on a stocked part", () => {
    const w = open();
    const wo = order(w);
    const variant = w.product("BALATA");
    w.receive(variant, 5, 250);
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "part",
          itemType: "product.variant",
          itemId: variant,
          warehouseId: w.warehouse,
          quantity: units(1),
          unitCost: lira(200),
        })
      )
    ).toEqual(["unitCost"]);
    // A null cost is no cost: the stocked part is taken.
    const stocked = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      itemType: "product.variant",
      itemId: variant,
      warehouseId: w.warehouse,
      quantity: units(1),
      unitCost: null,
    });
    expect(stocked.unitCost).toBeNull();
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: stocked.id,
          version: stocked.version,
          unitCost: lira(1),
        })
      )
    ).toEqual(["unitCost"]);
    // A free-text part (no card) keeps its purchase price; zero is a cost too.
    const loose = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      description: "Hortum kelepçesi",
      quantity: units(2),
      unitCost: 0,
    });
    expect(loose.unitCost).toBe(0);
    const priced = w.service.updateLine({
      id: loose.id,
      version: loose.version,
      unitCost: lira(12.5),
    });
    expect(priced.unitCost).toBe(lira(12.5));
    // Given a card and a warehouse, the stock follows it: the old cost is cleared.
    const nowStocked = w.service.updateLine({
      id: loose.id,
      version: priced.version,
      itemType: "product.variant",
      itemId: variant,
      warehouseId: w.warehouse,
    });
    expect(nowStocked.unitCost).toBeNull();
    expect(w.service.lineStock({ id: loose.id })?.reserved).toBe(units(2));
    for (const bad of [-1, 1.5, "10"])
      expect(
        fieldsOf(() =>
          w.service.addLine({
            workOrderId: wo.id,
            kind: "labour",
            quantity: units(1),
            unitCost: bad as never,
          })
        )
      ).toEqual(["unitCost"]);
  });

  test("without the stock hook a carded part is costed by hand", () => {
    const w = open({ stock: "none" });
    const wo = order(w);
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      itemType: "product.variant",
      itemId: OBJECT,
      warehouseId: w.warehouse,
      quantity: units(1),
      unitPrice: lira(100),
      unitCost: lira(60),
    });
    expect(line.unitCost).toBe(lira(60));
    expect(w.service.profitability({ workOrderIds: [wo.id] })[0]).toMatchObject(
      { materialCost: kurus(60), partCost: 0, uncostedLines: 0 }
    );
  });

  test("the serial number of the part fitted (parts.serial.assign)", () => {
    const w = open();
    const wo = order(w);
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      description: "Anakart",
      quantity: units(1),
      serialNo: "SN-0001",
    });
    expect(line.serialNo).toBe("SN-0001");
    const longest = "S".repeat(100);
    const changed = w.service.updateLine({
      id: line.id,
      version: line.version,
      serialNo: longest,
    });
    expect(changed.serialNo).toBe(longest);
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: line.id,
          version: changed.version,
          serialNo: `${longest}S`,
        })
      )
    ).toEqual(["serialNo"]);
    const blank = w.service.updateLine({
      id: line.id,
      version: changed.version,
      serialNo: "  ",
    });
    expect(blank.serialNo).toBeNull();
  });

  test("a moved line keeps its cost and serial number", () => {
    const w = open();
    const from = order(w);
    const to = order(w);
    const line = w.service.addLine({
      workOrderId: from.id,
      kind: "external_service",
      quantity: units(1),
      unitPrice: lira(500),
      unitCost: lira(400),
      serialNo: "DS-7",
      approvalStatus: "deferred",
      deferUrgency: "soon",
      deferUntil: "2026-12-01",
    });
    const moved = w.service.moveLine({
      id: line.id,
      version: line.version,
      toWorkOrderId: to.id,
    });
    expect(moved).toMatchObject({
      workOrderId: to.id,
      kind: "external_service",
      unitCost: lira(400),
      serialNo: "DS-7",
      approvalStatus: "pending",
    });
  });
});

describe("profitability", () => {
  test("the approved amount against the issues, the unit costs and what is uncosted", () => {
    const w = open();
    const wo = order(w);
    const variant = w.product("BALATA");
    w.receive(variant, 5, 250);
    const add = (input: Record<string, unknown>) =>
      w.service.addLine({
        workOrderId: wo.id,
        quantity: units(1),
        ...input,
      } as never);
    add({
      kind: "labour",
      quantity: units(1.5),
      unitPrice: lira(800),
      unitCost: lira(300),
    });
    add({
      kind: "part",
      itemType: "product.variant",
      itemId: variant,
      warehouseId: w.warehouse,
      quantity: units(2),
      unitPrice: lira(400),
    });
    add({ kind: "part", unitPrice: lira(120), unitCost: lira(70.5) });
    add({ kind: "service", unitPrice: lira(200) });
    add({
      kind: "external_service",
      unitPrice: lira(1000),
      unitCost: lira(750),
    });
    add({ kind: "surcharge", unitPrice: lira(50), unitCost: lira(10) });
    // Rejected and deferred lines earn nothing and cost nothing.
    add({
      kind: "labour",
      unitPrice: lira(999),
      unitCost: lira(999),
      approvalStatus: "rejected",
    });
    add({
      kind: "service",
      unitPrice: lira(999),
      approvalStatus: "deferred",
      deferUrgency: "watch",
      deferUntil: "2027-01-10",
    });
    const before = w.service.profitability({ workOrderIds: [wo.id] });
    expect(before).toEqual([
      {
        workOrderId: wo.id,
        code: wo.code,
        currency: "TRY",
        net: kurus(3370),
        partCost: 0,
        materialCost: kurus(70.5),
        labourCost: kurus(450),
        serviceCost: kurus(10),
        externalServiceCost: kurus(750),
        cost: kurus(1280.5),
        margin: kurus(2089.5),
        uncostedLines: 1,
      },
    ]);
    w.startWork(wo.id);
    w.step(wo.id, "complete");
    // The part left the stock at its weighted average cost: 2 × 250.
    expect(w.service.profitability({ workOrderIds: [wo.id] })[0]).toMatchObject(
      {
        partCost: kurus(500),
        cost: kurus(1780.5),
        margin: kurus(1589.5),
      }
    );
  });

  test("a unit cost rounds once per line to the minor unit", () => {
    const w = open();
    const wo = order(w);
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(3),
      unitCost: 3333,
    });
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      unitCost: 49,
    });
    w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      unitCost: 50,
    });
    // 0.9999 → 1.00; 0.0049 → 0.00; 0.0050 → 0.01.
    expect(
      w.service.profitability({ workOrderIds: [wo.id] })[0]?.labourCost
    ).toBe(101);
  });

  test("another currency: its own costs add up, a lira issue leaves cost and margin unknown", () => {
    const w = open();
    const variant = w.product("FILTRE");
    w.receive(variant, 2, 100);
    const plain = order(w, "EUR");
    w.service.addLine({
      workOrderId: plain.id,
      kind: "labour",
      quantity: units(1),
      unitPrice: lira(80),
      unitCost: lira(30),
    });
    const withPart = order(w, "EUR");
    w.service.addLine({
      workOrderId: withPart.id,
      kind: "part",
      itemType: "product.variant",
      itemId: variant,
      warehouseId: w.warehouse,
      quantity: units(1),
      unitPrice: lira(10),
    });
    w.startWork(withPart.id);
    w.step(withPart.id, "complete");
    const [a, b] = w.service.profitability({
      workOrderIds: [plain.id, withPart.id],
    });
    expect(a).toMatchObject({
      currency: "EUR",
      net: 8000,
      cost: 3000,
      margin: 5000,
    });
    expect(b).toMatchObject({
      currency: "EUR",
      net: 1000,
      partCost: kurus(100),
      cost: null,
      margin: null,
    });
  });

  test("unknown and repeated ids, and a list that is not one", () => {
    const w = open();
    const wo = order(w);
    expect(
      w.service
        .profitability({ workOrderIds: [wo.id, UNKNOWN, wo.id, 7 as never] })
        .map((row) => row.workOrderId)
    ).toEqual([wo.id]);
    expect(w.service.profitability({ workOrderIds: [] })).toEqual([]);
    expect(
      w.service.profitability({
        workOrderIds: Array.from({ length: 500 }, () => wo.id),
      })
    ).toHaveLength(1);
    expect(() =>
      w.service.profitability({
        workOrderIds: Array.from({ length: 501 }, () => wo.id),
      })
    ).toThrow(TypeError);
    expect(() =>
      w.service.profitability({ workOrderIds: "x" as never })
    ).toThrow(TypeError);
    expect(() => w.service.profitability(null as never)).toThrow(TypeError);
  });
});

describe("the free revisit", () => {
  const delivered = (w: World) => {
    const source = w.service.createWorkOrder({
      typeId: w.fieldType.id,
      customerAccountId: w.customer,
      objectType: "asset.object",
      objectId: OBJECT,
      complaint: "Kombi su akıtıyor",
      complaintCategory: "su",
    });
    w.startWork(source.id);
    w.step(source.id, "complete");
    w.step(source.id, "deliver");
    return w.service.getWorkOrder({ id: source.id }) as typeof source;
  };

  test("opened from an earlier order: same type, customer, object and complaint, free, under it", () => {
    const w = open();
    const source = delivered(w);
    const revisit = w.service.createFreeRevisit({
      sourceId: source.id,
      plannedStart: "2026-11-20T09:00",
      plannedEnd: "2026-11-20T12:00",
      note: "Düşük puan sonrası",
    });
    expect(revisit).toMatchObject({
      typeId: w.fieldType.id,
      parentId: source.id,
      customerAccountId: w.customer,
      objectType: "asset.object",
      objectId: OBJECT,
      complaint: "Kombi su akıtıyor",
      complaintCategory: "su",
      note: "Düşük puan sonrası",
      plannedStart: "2026-11-20T09:00",
      plannedEnd: "2026-11-20T12:00",
      status: "open",
      currency: "TRY",
    });
    expect(revisit.code).not.toBe(source.code);
    expect(w.service.getCoverage({ workOrderId: revisit.id })).toMatchObject({
      type: "free_revisit",
      payerAccountId: null,
      capAmount: null,
      deductible: null,
    });
    expect(w.service.listChildren({ id: source.id }).map((o) => o.id)).toEqual([
      revisit.id,
    ]);
    expect(w.events).toContainEqual({
      type: "workorder.work_order.saved",
      workOrderId: revisit.id,
      created: true,
    });
    // Its lines price nothing: the smallest price is refused, zero is taken.
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: revisit.id,
          kind: "labour",
          quantity: units(1),
          unitPrice: 1,
        })
      )
    ).toEqual(["unitPrice"]);
    const free = w.service.addLine({
      workOrderId: revisit.id,
      kind: "labour",
      quantity: units(1),
      unitPrice: 0,
      unitCost: lira(150),
    });
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: free.id,
          version: free.version,
          unitPrice: lira(10),
        })
      )
    ).toEqual(["unitPrice"]);
    expect(w.service.getTotal({ workOrderId: revisit.id })?.net).toBe(0);
    expect(
      w.service.profitability({ workOrderIds: [revisit.id] })[0]
    ).toMatchObject({ net: 0, cost: kurus(150), margin: -kurus(150) });
    // Its parent link stays: cleared it is refused, moved to another order it is taken.
    expect(
      fieldsOf(() =>
        w.service.updateWorkOrder({
          id: revisit.id,
          version: revisit.version,
          parentId: null,
        })
      )
    ).toEqual(["parentId"]);
    const other = order(w);
    expect(
      w.service.updateWorkOrder({
        id: revisit.id,
        version: revisit.version,
        parentId: other.id,
      }).parentId
    ).toBe(other.id);
    // The table refuses a payer, cap or deductible on it whatever writes it.
    expect(() =>
      w.db
        .prepare(
          "UPDATE workorder_coverage SET cap_amount = 0 WHERE work_order_id = ?"
        )
        .run(revisit.id)
    ).toThrow(/CHECK/);
  });

  test("a missing part completed for free leaves the stock at its cost", () => {
    const w = open();
    const variant = w.product("CONTA");
    w.receive(variant, 3, 40);
    const revisit = w.service.createFreeRevisit({ sourceId: delivered(w).id });
    w.service.addLine({
      workOrderId: revisit.id,
      kind: "part",
      itemType: "product.variant",
      itemId: variant,
      warehouseId: w.warehouse,
      quantity: units(1),
    });
    w.startWork(revisit.id);
    w.step(revisit.id, "complete");
    expect(w.onHand(variant)).toBe(units(2));
    expect(
      w.service.profitability({ workOrderIds: [revisit.id] })[0]
    ).toMatchObject({ net: 0, partCost: kurus(40), margin: -kurus(40) });
  });

  test("the coverage rules: no payer, cap or deductible, a parent, no priced line", () => {
    const w = open();
    const parent = order(w);
    const payer = w.account("Filo A.Ş.");
    expect(
      fieldsOf(() =>
        w.service.createWorkOrder({
          typeId: w.workshopType.id,
          coverage: { type: "free_revisit" },
        })
      )
    ).toEqual(["parentId"]);
    expect(
      fieldsOf(() =>
        w.service.createWorkOrder({
          typeId: w.workshopType.id,
          parentId: parent.id,
          coverage: {
            type: "free_revisit",
            payerAccountId: payer,
            capAmount: 0,
            deductible: 0,
          },
        })
      )
    ).toEqual([
      "coverage.payerAccountId",
      "coverage.capAmount",
      "coverage.deductible",
    ]);
    const taken = w.service.createWorkOrder({
      typeId: w.workshopType.id,
      parentId: parent.id,
      coverage: {
        type: "free_revisit",
        payerAccountId: null,
        capAmount: null,
        deductible: null,
      },
    });
    expect(w.service.getCoverage({ workOrderId: taken.id })?.type).toBe(
      "free_revisit"
    );
    // An order without a parent cannot become one.
    const orphan = order(w);
    const refused = refusal(() =>
      w.service.saveCoverage({ workOrderId: orphan.id, type: "free_revisit" })
    );
    expect(refused).toMatchObject({
      code: "INVALID",
      fields: [
        {
          field: "type",
          message: "Ücretsiz tekrar ziyaret bir üst iş emrine bağlı olmalı.",
        },
      ],
    });
    // Paid first, a priced line, then free again: refused until the price is 0.
    const paid = w.service.saveCoverage({
      workOrderId: taken.id,
      version: 1,
      type: "paid",
    });
    const line = w.service.addLine({
      workOrderId: taken.id,
      kind: "service",
      quantity: units(1),
      unitPrice: lira(100),
    });
    expect(
      fieldsOf(() =>
        w.service.saveCoverage({
          workOrderId: taken.id,
          version: paid.version,
          type: "free_revisit",
        })
      )
    ).toEqual(["type"]);
    w.service.updateLine({ id: line.id, version: line.version, unitPrice: 0 });
    expect(
      w.service.saveCoverage({
        workOrderId: taken.id,
        version: paid.version,
        type: "free_revisit",
      }).type
    ).toBe("free_revisit");
  });

  test("a priced deferred line cannot move into it; a free one can", () => {
    const w = open();
    const from = order(w);
    const defer = (unitPrice: number) =>
      w.service.addLine({
        workOrderId: from.id,
        kind: "service",
        quantity: units(1),
        unitPrice,
        approvalStatus: "deferred",
        deferUrgency: "urgent",
        deferUntil: "2026-11-30",
      });
    const priced = defer(lira(300));
    const zero = defer(0);
    const revisit = w.service.createFreeRevisit({ sourceId: from.id });
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: priced.id,
          version: priced.version,
          toWorkOrderId: revisit.id,
        })
      )
    ).toEqual(["toWorkOrderId"]);
    expect(
      w.service.moveLine({
        id: zero.id,
        version: zero.version,
        toWorkOrderId: revisit.id,
      }).workOrderId
    ).toBe(revisit.id);
  });

  test("refusals: a cancelled, missing or unknown source", () => {
    const w = open();
    const source = order(w);
    w.step(source.id, "cancel", "Müşteri vazgeçti");
    expect(
      refusal(() => w.service.createFreeRevisit({ sourceId: source.id }))
    ).toMatchObject({
      code: "INVALID",
      fields: [
        {
          field: "sourceId",
          message: "İptal edilmiş iş emrinden tekrar ziyaret açılamaz.",
        },
      ],
    });
    expect(fieldsOf(() => w.service.createFreeRevisit({} as never))).toEqual([
      "sourceId",
    ]);
    expect(
      fieldsOf(() => w.service.createFreeRevisit({ sourceId: "x" }))
    ).toEqual(["sourceId"]);
    expect(
      refusal(() => w.service.createFreeRevisit({ sourceId: UNKNOWN })).code
    ).toBe("NOT_FOUND");
    expect(() => w.service.createFreeRevisit(null as never)).toThrow(TypeError);
  });
});

describe("the host's requirements (service.visit_complete, expert_approved, open_safekeeping)", () => {
  test("each guards its transitions with the engine's check and sentence", () => {
    const state = { expert: false, visits: false, safekeeping: true };
    const seen: unknown[] = [];
    const w = open({
      hostRequirements: [
        {
          key: "service.expert_approved",
          transitions: ["start"],
          message: "Eksper onayı bekleniyor.",
          check: () => state.expert,
        },
        {
          key: "service.visit_complete",
          transitions: ["complete"],
          check: ({ workOrder, lines, transition, actorId, params }) => {
            seen.push({
              id: workOrder.id,
              lines: lines.length,
              transition,
              actorId,
              params,
            });
            return state.visits || "Ziyaret satırlarının sonucu girilmedi.";
          },
        },
        {
          key: "service.open_safekeeping",
          transitions: ["close"],
          check: () => !state.safekeeping || "Açık emanet var.",
        },
      ],
    });
    const wo = order(w);
    w.service.addLine({ workOrderId: wo.id, kind: "labour", quantity: 1 });
    expect(
      w.status(wo.id).transitions.find((t) => t.key === "start")?.blockers
    ).toMatchObject([
      { kind: "requirement", message: "Eksper onayı bekleniyor." },
    ]);
    expect(() => w.step(wo.id, "start")).toThrow(
      expect.objectContaining({ code: "BLOCKED" })
    );
    state.expert = true;
    w.step(wo.id, "start");
    expect(() => w.step(wo.id, "complete")).toThrow(
      expect.objectContaining({ code: "BLOCKED" })
    );
    expect(
      w.status(wo.id).transitions.find((t) => t.key === "complete")?.blockers
    ).toMatchObject([
      {
        kind: "requirement",
        requirement: "service.visit_complete",
        message: "Ziyaret satırlarının sonucu girilmedi.",
      },
    ]);
    expect(seen[0]).toEqual({
      id: wo.id,
      lines: 1,
      transition: "complete",
      actorId: "admin",
      params: {},
    });
    state.visits = true;
    w.step(wo.id, "complete");
    w.step(wo.id, "deliver");
    expect(() => w.step(wo.id, "close")).toThrow(
      expect.objectContaining({ code: "BLOCKED" })
    );
    state.safekeeping = false;
    w.step(wo.id, "close");
    expect(w.status(wo.id).state).toBe("closed");
  });

  test("a key of the package's own, or one given twice, is a programmer's mistake", () => {
    const w = open();
    const make = (keys: string[]) => () =>
      createWorkOrderService(w.data, {
        workflow: () => w.workflow,
        party: w.party,
        hostRequirements: keys.map((key) => ({
          key,
          transitions: ["close"] as const,
          check: () => true,
        })),
      });
    expect(make(["workorder.no_pending_approval"])).toThrow(TypeError);
    expect(make(["service.a", "service.a"])).toThrow(TypeError);
    expect(make(["service.a", "service.b"])).not.toThrow();
  });
});
