import { afterEach, describe, expect, test } from "vitest";

import {
  caught,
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
const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79";

describe("adding and changing lines", () => {
  test("defaults, sort order, the total and the event", () => {
    const w = open();
    const wo = w.order();
    const first = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1.5),
    });
    expect(first).toMatchObject({
      sortOrder: 0,
      description: "",
      itemType: null,
      warehouseId: null,
      unitPrice: 0,
      discountRate: 0,
      vatRate: 0,
      unitCost: null,
      serialNo: null,
      employeeId: null,
      coverageIncluded: true,
      partClass: null,
      approvalStatus: "not_required",
      deferUrgency: null,
      deferUntil: null,
      deferredOutcome: null,
      movedToLineId: null,
      note: "",
      net: 0,
    });
    const second = w.service.addLine({
      workOrderId: wo.id,
      kind: "surcharge",
      description: "Hafta sonu",
      quantity: units(1),
      unitPrice: lira(250),
      discountRate: 1000,
      vatRate: 2000,
      unitCode: "C62",
      employeeId: UNKNOWN,
      coverageIncluded: false,
      partClass: "OEM",
      note: "Not",
    });
    expect(second).toMatchObject({ sortOrder: 1, net: kurus(225) });
    expect(w.service.getTotal({ workOrderId: wo.id })).toMatchObject({
      surchargeNet: kurus(225),
      uncoveredNet: kurus(225),
      vat: kurus(45),
    });
    expect(w.events).toContainEqual({
      type: "workorder.line.saved",
      workOrderId: wo.id,
      lineId: second.id,
    });
    const changed = w.service.updateLine({
      id: second.id,
      version: second.version,
      kind: "service",
      sortOrder: 0,
      unitCode: " ",
      partClass: null,
    });
    expect(changed).toMatchObject({
      kind: "service",
      sortOrder: 0,
      unitCode: null,
      partClass: null,
    });
    expect(
      w.service.listLines({ workOrderId: wo.id }).map((line) => line.id)
    ).toEqual([first.id, second.id]);
    expect(w.service.getLine({ id: UNKNOWN })).toBeNull();
    expect(w.service.lineStock({ id: UNKNOWN })).toBeNull();
  });

  test("refusals of a line's fields", () => {
    const w = open();
    const wo = w.order();
    expect(
      fieldsOf(() => w.service.addLine({ workOrderId: wo.id } as never))
    ).toEqual(["kind", "quantity"]);
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "gift" as never,
          quantity: 0,
          description: "x".repeat(1001),
          itemType: "product.variant",
          warehouseId: "x",
          unitPrice: -1,
          discountRate: 10_001,
          vatRate: 1.5,
          unitCost: -2,
          serialNo: 9 as never,
          employeeId: "x",
          coverageIncluded: 1 as never,
          partClass: "x".repeat(41),
          note: null as never,
          sortOrder: -1,
          approvalStatus: "maybe" as never,
        })
      )
    ).toEqual([
      "kind",
      "description",
      "itemType",
      "warehouseId",
      "quantity",
      "unitPrice",
      "discountRate",
      "vatRate",
      "unitCost",
      "serialNo",
      "employeeId",
      "coverageIncluded",
      "partClass",
      "note",
      "sortOrder",
      "approvalStatus",
    ]);
    expect(
      caught(() =>
        w.service.addLine({
          workOrderId: UNKNOWN,
          kind: "labour",
          quantity: 1,
        })
      )
    ).toMatchObject({ code: "NOT_FOUND" });
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
    });
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: line.id,
          version: line.version,
          approvalStatus: "approved",
        } as never)
      )
    ).toEqual(["approvalStatus"]);
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: line.id,
          version: line.version,
          deferUntil: "2027-01-01",
        } as never)
      )
    ).toEqual(["approvalStatus"]);
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: line.id,
          version: line.version,
          deferUrgency: "soon",
        } as never)
      )
    ).toEqual(["approvalStatus"]);
    expect(
      fieldsOf(() =>
        w.service.updateLine({
          id: line.id,
          version: line.version,
          kind: "x" as never,
        })
      )
    ).toEqual(["kind"]);
    expect(
      caught(() => w.service.updateLine({ id: UNKNOWN, version: 1 }))
    ).toMatchObject({ code: "NOT_FOUND" });
    expect(() => w.service.addLine("x" as never)).toThrow(TypeError);
  });

  test("a stocked part needs a warehouse: the given one, the hook's, else a refusal", () => {
    const w = open({
      hooks: {
        defaultWarehouse: (workOrder) =>
          workOrder.objectId === OBJECT ? null : (van as string),
      },
    });
    const van = w.ledger.warehouses.save({
      id: null,
      code: "ARC",
      name: "Araç",
    });
    const balata = w.product("BALATA");
    w.receive(balata, 2, 100, { warehouseId: van });
    const wo = w.order();
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      itemType: "product.variant",
      itemId: balata,
      quantity: units(1),
    });
    expect(line.warehouseId).toBe(van);
    expect(w.service.lineStock({ id: line.id })?.reserved).toBe(units(1));
    // Cleared on a change: the hook gives it back.
    const cleared = w.service.updateLine({
      id: line.id,
      version: line.version,
      warehouseId: null,
    });
    expect(cleared.warehouseId).toBe(van);
    const elsewhere = w.order({ objectType: "asset.object", objectId: OBJECT });
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: elsewhere.id,
          kind: "part",
          itemType: "product.variant",
          itemId: balata,
          quantity: units(1),
        })
      )
    ).toEqual(["warehouseId"]);
  });

  test("without a hook a carded part without a warehouse is refused", () => {
    const w = open();
    const wo = w.order();
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "part",
          itemType: "product.variant",
          itemId: UNKNOWN,
          quantity: units(1),
        })
      )
    ).toEqual(["warehouseId"]);
  });
});

describe("approvals and deferrals", () => {
  test("a deferral needs its urgency and day, which nothing else takes", () => {
    const w = open();
    const wo = w.order();
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "labour",
          quantity: units(1),
          approvalStatus: "deferred",
        })
      )
    ).toEqual(["deferUrgency"]);
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "labour",
          quantity: units(1),
          approvalStatus: "deferred",
          deferUrgency: "later" as never,
          deferUntil: "2027-02-30",
        })
      )
    ).toEqual(["deferUrgency", "deferUntil"]);
    expect(
      fieldsOf(() =>
        w.service.addLine({
          workOrderId: wo.id,
          kind: "labour",
          quantity: units(1),
          deferUntil: "2027-02-01",
        })
      )
    ).toEqual(["deferUrgency"]);
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      unitPrice: lira(100),
      approvalStatus: "pending",
    });
    expect(
      fieldsOf(() =>
        w.service.setLineApproval({
          id: line.id,
          version: line.version,
        } as never)
      )
    ).toEqual(["status"]);
    const deferred = w.service.setLineApproval({
      id: line.id,
      version: line.version,
      status: "deferred",
      deferUrgency: "urgent",
      deferUntil: "2027-01-10",
    });
    expect(deferred).toMatchObject({
      approvalStatus: "deferred",
      deferUrgency: "urgent",
      deferUntil: "2027-01-10",
      deferredOutcome: "open",
    });
    expect(w.service.getTotal({ workOrderId: wo.id })).toMatchObject({
      net: 0,
      deferredNet: kurus(100),
    });
    const approved = w.service.setLineApproval({
      id: line.id,
      version: deferred.version,
      status: "approved",
    });
    expect(approved).toMatchObject({
      deferUrgency: null,
      deferUntil: null,
      deferredOutcome: null,
    });
    expect(
      fieldsOf(() =>
        w.service.setDeferredOutcome({
          id: line.id,
          version: approved.version,
          outcome: "abandoned",
        })
      )
    ).toEqual(["id"]);
  });

  test("the deferred list outlives its order; given up and brought back", () => {
    const w = open();
    const wo = w.order({ objectType: "asset.object", objectId: OBJECT });
    const soon = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      description: "Lastik değişimi",
      quantity: units(1),
      approvalStatus: "deferred",
      deferUrgency: "soon",
      deferUntil: "2027-03-01",
    });
    const urgent = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      approvalStatus: "deferred",
      deferUrgency: "urgent",
      deferUntil: "2027-06-01",
    });
    const watch = w.service.addLine({
      workOrderId: w.order().id,
      kind: "labour",
      quantity: units(1),
      approvalStatus: "deferred",
      deferUrgency: "watch",
      deferUntil: "2027-01-01",
    });
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    w.step(wo.id, "deliver");
    w.step(wo.id, "close");
    const ids = (query?: Parameters<World["service"]["listDeferred"]>[0]) =>
      w.service.listDeferred(query).rows.map((row) => row.id);
    expect(ids()).toEqual([urgent.id, soon.id, watch.id]);
    expect(w.service.listDeferred().rows[0]).toMatchObject({
      workOrderCode: wo.code,
      customerAccountId: w.customer,
      objectType: "asset.object",
      objectId: OBJECT,
    });
    expect(ids({ objectType: "asset.object", objectId: OBJECT })).toEqual([
      urgent.id,
      soon.id,
    ]);
    expect(ids({ customerAccountId: w.insurer })).toEqual([]);
    expect(ids({ dueBy: "2027-03-01" })).toEqual([soon.id, watch.id]);
    expect(ids({ urgency: "soon" })).toEqual([soon.id]);
    expect(ids({ urgency: ["watch", "urgent", "watch"] })).toEqual([
      urgent.id,
      watch.id,
    ]);
    expect(ids({ urgency: [] })).toEqual([urgent.id, soon.id, watch.id]);
    expect(
      fieldsOf(() => w.service.listDeferred({ urgency: "later" as never }))
    ).toEqual(["urgency"]);
    const given = w.service.setDeferredOutcome({
      id: soon.id,
      version: soon.version,
      outcome: "abandoned",
    });
    expect(given.deferredOutcome).toBe("abandoned");
    expect(ids()).toEqual([urgent.id, watch.id]);
    expect(ids({ outcome: "abandoned" })).toEqual([soon.id]);
    expect(ids({ outcome: "all", limit: 2, offset: 1 })).toEqual([
      soon.id,
      watch.id,
    ]);
    expect(w.service.listDeferred({ limit: 1 }).total).toBe(2);
    const back = w.service.setDeferredOutcome({
      id: soon.id,
      version: given.version,
      outcome: "open",
    });
    expect(back.deferredOutcome).toBe("open");
    expect(
      fieldsOf(() =>
        w.service.setDeferredOutcome({
          id: soon.id,
          version: back.version,
          outcome: "moved" as never,
        })
      )
    ).toEqual(["outcome"]);
    expect(
      fieldsOf(() =>
        w.service.setDeferredOutcome({
          id: soon.id,
          version: back.version,
        } as never)
      )
    ).toEqual(["outcome"]);
    expect(() => w.service.listDeferred(5 as never)).toThrow(TypeError);
  });
});

describe("moving a line", () => {
  test("a deferred line brought into a new order; the old one stays as moved", () => {
    const w = open();
    const first = w.order();
    const line = w.service.addLine({
      workOrderId: first.id,
      kind: "labour",
      description: "Fren hidroliği",
      quantity: units(1),
      unitPrice: lira(300),
      employeeId: UNKNOWN,
      coverageIncluded: false,
      approvalStatus: "deferred",
      deferUrgency: "soon",
      deferUntil: "2027-01-15",
    });
    w.step(first.id, "start");
    w.step(first.id, "complete");
    const later = w.order();
    const moved = w.service.moveLine({
      id: line.id,
      version: line.version,
      toWorkOrderId: later.id,
    });
    expect(moved).toMatchObject({
      workOrderId: later.id,
      approvalStatus: "pending",
      employeeId: null,
      coverageIncluded: true,
      description: "Fren hidroliği",
    });
    const old = w.service.getLine({ id: line.id });
    expect(old).toMatchObject({
      deferredOutcome: "moved",
      movedToLineId: moved.id,
    });
    expect(w.service.getTotal({ workOrderId: later.id })).toMatchObject({
      pendingCount: 1,
      pendingNet: kurus(300),
    });
    // A moved line no longer changes, nor moves again; its locked order refuses first.
    const version = old?.version as number;
    expect(
      caught(() => w.service.updateLine({ id: line.id, version, note: "x" }))
    ).toMatchObject({ code: "WRONG_STATUS" });
    expect(
      fieldsOf(() =>
        w.service.setDeferredOutcome({ id: line.id, version, outcome: "open" })
      )
    ).toEqual(["id"]);
    const open2 = w.order();
    const second = w.service.addLine({
      workOrderId: open2.id,
      kind: "labour",
      quantity: units(1),
      approvalStatus: "deferred",
      deferUrgency: "watch",
      deferUntil: "2027-05-01",
    });
    w.service.moveLine({
      id: second.id,
      version: second.version,
      toWorkOrderId: later.id,
    });
    const moved2 = w.service.getLine({ id: second.id });
    const v2 = moved2?.version as number;
    for (const work of [
      () => w.service.updateLine({ id: second.id, version: v2, note: "x" }),
      () => w.service.removeLine({ id: second.id, version: v2 }),
      () =>
        w.service.setLineApproval({
          id: second.id,
          version: v2,
          status: "approved",
        }),
    ])
      expect(fieldsOf(work)).toEqual(["id"]);
    expect(
      fieldsOf(() =>
        w.service.moveLine({ id: line.id, version, toWorkOrderId: later.id })
      )
    ).toEqual(["id"]);
  });

  test("refusals: a rejected or issued line, the same order, another currency", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 3, 100);
    const wo = w.order();
    const target = w.order();
    const rejected = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
      approvalStatus: "rejected",
    });
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: rejected.id,
          version: rejected.version,
          toWorkOrderId: target.id,
        })
      )
    ).toEqual(["id"]);
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
    });
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: line.id,
          version: line.version,
          toWorkOrderId: wo.id,
        })
      )
    ).toEqual(["toWorkOrderId"]);
    expect(
      fieldsOf(() =>
        w.service.moveLine({ id: line.id, version: line.version } as never)
      )
    ).toEqual(["toWorkOrderId"]);
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: line.id,
          version: line.version,
          toWorkOrderId: target.id,
          approvalStatus: "deferred" as never,
        })
      )
    ).toEqual(["approvalStatus"]);
    const euro = w.order({ currency: "EUR" });
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: line.id,
          version: line.version,
          toWorkOrderId: euro.id,
        })
      )
    ).toEqual(["toWorkOrderId"]);
    expect(
      caught(() =>
        w.service.moveLine({
          id: line.id,
          version: line.version,
          toWorkOrderId: UNKNOWN,
        })
      )
    ).toMatchObject({ code: "NOT_FOUND" });
    // A line whose part left the stock stays where it left.
    const part = w.part(wo.id, balata, 1);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    w.step(wo.id, "reopen", "Ek iş");
    const fresh = w.service.getLine({ id: part.id });
    expect(
      fieldsOf(() =>
        w.service.moveLine({
          id: part.id,
          version: fresh?.version as number,
          toWorkOrderId: target.id,
        })
      )
    ).toEqual(["id"]);
    // A locked target refuses.
    w.step(target.id, "cancel", "İptal");
    const plain = w.service.getLine({ id: line.id });
    expect(
      caught(() =>
        w.service.moveLine({
          id: line.id,
          version: plain?.version as number,
          toWorkOrderId: target.id,
        })
      )
    ).toMatchObject({ code: "WRONG_STATUS" });
  });
});

describe("the optimistic lock over the lines", () => {
  test("each line write takes the line's version; the order's stays its own", () => {
    const w = open();
    const wo = w.order();
    const target = w.order();
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
    });
    const changed = w.service.updateLine({
      id: line.id,
      version: line.version,
      note: "Bir",
    });
    expect(changed.version).toBe(line.version + 1);
    expect(w.service.getWorkOrder({ id: wo.id })?.version).toBe(wo.version);
    const stale = line.version;
    for (const work of [
      () => w.service.updateLine({ id: line.id, version: stale, note: "İki" }),
      () =>
        w.service.setLineApproval({
          id: line.id,
          version: stale,
          status: "approved",
        }),
      () =>
        w.service.moveLine({
          id: line.id,
          version: stale,
          toWorkOrderId: target.id,
        }),
      () => w.service.removeLine({ id: line.id, version: stale }),
    ])
      expect(caught(work)).toMatchObject({
        name: "DataError",
        code: "VERSION_CONFLICT",
      });
    expect(w.service.getLine({ id: line.id })?.note).toBe("Bir");
    expect(w.service.listLines({ workOrderId: target.id })).toEqual([]);
  });
});

describe("a world without the stock hook", () => {
  test("parts hold no stock; nothing is retried, issued or costed from the ledger", () => {
    const w = open({ stock: "none" });
    const balata = w.product("BALATA");
    const wo = w.order();
    const line = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      itemType: "product.variant",
      itemId: balata,
      quantity: units(1),
      unitCost: lira(80),
    });
    expect(line.warehouseId).toBeNull();
    expect(w.service.lineStock({ id: line.id })).toBeNull();
    expect(w.service.listLines({ workOrderId: wo.id })[0]?.stock).toBeNull();
    expect(w.service.retryReservations()).toBe(0);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.service.issuedParts({ workOrderId: wo.id })).toEqual([]);
    expect(w.onHand(balata)).toBe(0);
  });
});
