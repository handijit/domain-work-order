import { DatabaseSync } from "node:sqlite";

import { migrateDataTables, migrateModule } from "@handijitcom/data/sqlite";
import { afterEach, describe, expect, test } from "vitest";

import {
  migrateWorkOrderSchema,
  WORK_ORDER_SCHEMA_V1_SQL,
  workOrderSchemaVersion,
} from "../../lib/sqlite";
import { caught, kurus, lira, openWorld, units } from "../support/world";
import type { World, WorldOptions } from "../support/world";

// "Stoktan düş" (`deductStock`, program-docs ux/oto-servis.md §1.4): on, a carded part line
// reserves and is issued on completion as before; off, the stock never follows the line — no
// reservation, no issue, no "to order" — while its amount counts the same.

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const OFF = { deductStock: false };

const fresh = (w: World, id: string) =>
  w.service.getLine({ id }) as NonNullable<
    ReturnType<World["service"]["getLine"]>
  >;

describe("a line with deductStock off never reserves or issues", () => {
  test("new lines are on; off holds nothing, waits for nothing, issues nothing", () => {
    const w = open();
    const balata = w.product("BALATA");
    const filtre = w.product("FILTRE");
    w.receive(balata, 5, 200);
    const wo = w.order();
    const on = w.part(wo.id, balata, 1);
    expect(on.deductStock).toBe(true);
    const off = w.part(wo.id, balata, 2, OFF);
    // Short stock: the line is not "to order" and goods arriving do not pick it.
    const short = w.part(wo.id, filtre, 3, OFF);
    expect(off.deductStock).toBe(false);
    expect(w.service.lineStock({ id: off.id })).toBeNull();
    expect(w.service.lineStock({ id: short.id })).toBeNull();
    expect(w.reserved(balata)).toBe(units(1));
    expect(w.reserved(filtre)).toBe(0);
    w.receive(filtre, 10, 50);
    expect(w.service.retryReservations()).toBe(0);
    expect(w.reserved(filtre)).toBe(0);
    // Its amount counts the same.
    expect(w.service.getTotal({ workOrderId: wo.id })?.partNet).toBe(
      kurus(600)
    );
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(4));
    expect(w.onHand(filtre)).toBe(units(10));
    expect(
      w.service.issuedParts({ workOrderId: wo.id }).map((part) => part.lineId)
    ).toEqual([on.id]);
  });

  test("off needs no warehouse and may carry its unit cost; on refuses one", () => {
    const w = open();
    const balata = w.product("BALATA");
    const wo = w.order();
    const off = w.part(wo.id, balata, 1, {
      ...OFF,
      warehouseId: null,
      unitCost: lira(80),
    });
    expect(off).toMatchObject({ warehouseId: null, unitCost: lira(80) });
    // Turned on without a warehouse and with no default: the warehouse is asked for.
    expect(
      caught(() =>
        w.service.updateLine({
          id: off.id,
          version: off.version,
          deductStock: true,
        })
      ).fields?.map((field) => field.field)
    ).toEqual(["warehouseId"]);
    const placed = w.service.updateLine({
      id: off.id,
      version: off.version,
      warehouseId: w.warehouse,
    });
    // On: the cost is the issue's, so the stored one goes.
    const on = w.service.updateLine({
      id: off.id,
      version: placed.version,
      deductStock: true,
    });
    expect(on.unitCost).toBeNull();
    expect(
      caught(() =>
        w.service.updateLine({
          id: off.id,
          version: on.version,
          unitCost: lira(1),
        })
      ).fields?.map((field) => field.field)
    ).toEqual(["unitCost"]);
    expect(
      caught(() =>
        w.service.updateLine({
          id: off.id,
          version: on.version,
          deductStock: "no" as never,
        })
      ).fields?.map((field) => field.field)
    ).toEqual(["deductStock"]);
  });

  test("profitability: off is costed by its own unit cost, else at the average on completion", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 5, 200);
    const wo = w.order();
    w.part(wo.id, balata, 1);
    w.part(wo.id, balata, 1, { ...OFF, unitCost: lira(150) });
    const bare = w.part(wo.id, balata, 1, OFF);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.service.profitability({ workOrderIds: [wo.id] })[0]).toMatchObject(
      {
        net: kurus(300),
        partCost: kurus(400),
        materialCost: kurus(150),
        uncostedLines: 0,
      }
    );
    expect(fresh(w, bare.id).stockCost).toBe(lira(200));
  });

  test("without the stock's average cost, off is uncosted without a unit cost of its own", () => {
    const w = open({ stock: "no-average" });
    const balata = w.product("BALATA");
    w.receive(balata, 5, 200);
    const wo = w.order();
    const off = w.part(wo.id, balata, 1, OFF);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(fresh(w, off.id).stockCost).toBeNull();
    expect(w.service.profitability({ workOrderIds: [wo.id] })[0]).toMatchObject(
      { partCost: 0, materialCost: 0, uncostedLines: 1 }
    );
  });

  test("a serial number goes with the stock: off clears it and refuses one", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1", 100);
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    const assigned = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: sn,
    });
    const off = w.service.updateLine({
      id: line.id,
      version: assigned.version,
      deductStock: false,
    });
    expect(off.serialId).toBeNull();
    expect(
      caught(() =>
        w.service.assignLineSerial({
          id: line.id,
          version: off.version,
          serialId: sn,
        })
      ).fields?.map((field) => field.field)
    ).toEqual(["serialId"]);
  });
});

describe("toggling on an open order reserves (on) or releases (off)", () => {
  test("off releases the line's reservation, on takes it again", () => {
    const w = open();
    const yag = w.product("YAG");
    w.receive(yag, 4, 50);
    const wo = w.order();
    const line = w.part(wo.id, yag, 3);
    expect(w.reserved(yag)).toBe(units(3));
    const off = w.service.updateLine({
      id: line.id,
      version: line.version,
      deductStock: false,
    });
    expect(off.deductStock).toBe(false);
    expect(w.reserved(yag)).toBe(0);
    expect(w.service.lineStock({ id: line.id })).toBeNull();
    const on = w.service.updateLine({
      id: line.id,
      version: off.version,
      deductStock: true,
    });
    expect(on.deductStock).toBe(true);
    expect(w.reserved(yag)).toBe(units(3));
    // Turned on past the stock, it waits for goods like any other line.
    const other = w.part(wo.id, yag, 2, OFF);
    w.service.updateLine({
      id: other.id,
      version: other.version,
      deductStock: true,
    });
    expect(w.service.lineStock({ id: other.id })).toEqual({
      reserved: 0,
      issued: 0,
      toOrder: true,
    });
  });

  test("a moved line keeps its choice", () => {
    const w = open();
    const disk = w.product("DISK");
    w.receive(disk, 2, 400);
    const from = w.order();
    const to = w.order();
    const line = w.part(from.id, disk, 2, OFF);
    const moved = w.service.moveLine({
      id: line.id,
      version: line.version,
      toWorkOrderId: to.id,
    });
    expect(moved.deductStock).toBe(false);
    expect(w.reserved(disk)).toBe(0);
    const kept = w.part(from.id, disk, 1);
    const carried = w.service.moveLine({
      id: kept.id,
      version: kept.version,
      toWorkOrderId: to.id,
    });
    expect(carried.deductStock).toBe(true);
    expect(w.service.lineStock({ id: carried.id })?.reserved).toBe(units(1));
  });
});

describe("the completion (Hazır) issues only the lines with deductStock on", () => {
  test("mixed lines: only the on lines leave the stock", () => {
    const w = open();
    const balata = w.product("BALATA");
    const yag = w.product("YAG");
    w.receive(balata, 10, 100);
    w.receive(yag, 10, 40);
    const wo = w.order();
    const a = w.part(wo.id, balata, 2);
    w.part(wo.id, balata, 3, OFF);
    w.part(wo.id, yag, 4, OFF);
    const d = w.part(wo.id, yag, 1);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(8));
    expect(w.onHand(yag)).toBe(units(9));
    expect(w.reserved(balata) + w.reserved(yag)).toBe(0);
    expect(
      w.service
        .issuedParts({ workOrderId: wo.id })
        .map((part) => part.lineId)
        .sort()
    ).toEqual([a.id, d.id].sort());
  });

  test("reopened, turned off and completed again: what left comes back", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 3, 100);
    const wo = w.order();
    const line = w.part(wo.id, balata, 2);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(1));
    w.step(wo.id, "reopen", "Müşterinin parçası");
    w.service.updateLine({
      id: line.id,
      version: fresh(w, line.id).version,
      deductStock: false,
    });
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(3));
    expect(w.service.issuedParts({ workOrderId: wo.id })).toEqual([]);
  });
});

describe("reject, defer, delete and cancel release only what was reserved", () => {
  test("each step lets go of the on line's reservation; the off line's stock never moves", () => {
    const w = open();
    const yag = w.product("YAG");
    w.receive(yag, 10, 50);
    const wo = w.order();
    const reject = w.part(wo.id, yag, 1, { approvalStatus: "pending" });
    const rejectOff = w.part(wo.id, yag, 1, {
      ...OFF,
      approvalStatus: "pending",
    });
    const defer = w.part(wo.id, yag, 2);
    const deferOff = w.part(wo.id, yag, 2, OFF);
    const remove = w.part(wo.id, yag, 3);
    const removeOff = w.part(wo.id, yag, 3, OFF);
    w.part(wo.id, yag, 1);
    w.part(wo.id, yag, 1, OFF);
    expect(w.reserved(yag)).toBe(units(7));
    const balance = (): number =>
      w.ledger.available(yag as never, w.warehouse as never);
    expect(balance()).toBe(units(3));

    for (const line of [reject, rejectOff])
      w.service.setLineApproval({
        id: line.id,
        version: line.version,
        status: "rejected",
      });
    expect(w.reserved(yag)).toBe(units(6));
    for (const line of [defer, deferOff])
      w.service.setLineApproval({
        id: line.id,
        version: line.version,
        status: "deferred",
        deferUrgency: "soon",
        deferUntil: "2027-03-01",
      });
    expect(w.reserved(yag)).toBe(units(4));
    for (const line of [remove, removeOff])
      w.service.removeLine({ id: line.id, version: line.version });
    expect(w.reserved(yag)).toBe(units(1));
    w.step(wo.id, "cancel", "Müşteri vazgeçti");
    expect(w.reserved(yag)).toBe(0);
    expect(w.onHand(yag)).toBe(units(10));
    expect(balance()).toBe(units(10));
    // The off lines never held a reservation at all.
    const sources = (
      w.db
        .prepare(
          "SELECT DISTINCT source_id FROM stock_reservation WHERE source_type = 'workorder.line'"
        )
        .all() as { source_id: string }[]
    ).map((row) => row.source_id);
    for (const line of [rejectOff, deferOff, removeOff])
      expect(sources).not.toContain(line.id);
  });
});

describe("schema steps 2 and 3", () => {
  test("lines from before the steps are on and hold no stock cost", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    migrateModule(db, {
      name: "party",
      steps: [
        "CREATE TABLE party_account (id TEXT PRIMARY KEY); CREATE TABLE party_contact_address (id TEXT PRIMARY KEY);",
      ],
    });
    migrateModule(db, { name: "workorder", steps: [WORK_ORDER_SCHEMA_V1_SQL] });
    const at = "2026-12-01T09:00:00.000Z";
    const id = (n: number): string =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    db.prepare(
      "INSERT INTO workorder_type (id, created_at, updated_at, code, code_key, name) VALUES (?, ?, ?, 'B', 'b', 'Bakım')"
    ).run(id(1), at, at);
    db.prepare(
      "INSERT INTO workorder_work_order (id, created_at, updated_at, code, code_key, type_id, status, currency, opened_on) VALUES (?, ?, ?, 'IE-1', 'ie-1', ?, 'open', 'TRY', '2026-12-01')"
    ).run(id(2), at, at, id(1));
    db.prepare(
      "INSERT INTO workorder_line (id, created_at, updated_at, work_order_id, kind, quantity, approval_status) VALUES (?, ?, ?, ?, 'part', 10000, 'not_required')"
    ).run(id(3), at, at, id(2));
    expect(workOrderSchemaVersion(db)).toBe(1);
    expect(migrateWorkOrderSchema(db)).toEqual({ from: 1, to: 3 });
    expect(
      db.prepare("SELECT deduct_stock, stock_cost FROM workorder_line").get()
    ).toEqual({ deduct_stock: 1, stock_cost: null });
    db.close();
  });
});

// program-docs ux/oto-servis.md 1.4: "Stoktan düş" changes only the part's stock. Every cost and
// profit figure counts an unchecked line exactly as if it had been issued: the part's weighted
// average cost when the order completes ("Hazır"), times the quantity; never 0.
describe("an unchecked part line costs what its issue would have", () => {
  const costed = (w: World, id: string) => {
    const profit = w.service.profitability({ workOrderIds: [id] })[0];
    return {
      partCost: profit?.partCost,
      cost: profit?.cost,
      margin: profit?.margin,
      uncostedLines: profit?.uncostedLines,
    };
  };

  for (const stock of ["ledger", "memory"] as const)
    test(`checked and unchecked lines of the same part give the same cost and margin (${stock})`, () => {
      const w = open({ stock });
      const balata = w.product("BALATA");
      w.receive(balata, 2, 100);
      w.receive(balata, 2, 300);
      const checked = w.order();
      const unchecked = w.order();
      w.part(checked.id, balata, 3);
      const line = w.part(unchecked.id, balata, 3, OFF);
      // Nothing is costed before "Hazır", either way.
      expect(costed(w, unchecked.id)).toEqual(costed(w, checked.id));
      expect(costed(w, unchecked.id).partCost).toBe(0);
      for (const id of [checked.id, unchecked.id]) {
        w.step(id, "start");
        w.step(id, "complete");
      }
      expect(costed(w, unchecked.id)).toEqual(costed(w, checked.id));
      expect(costed(w, unchecked.id)).toEqual({
        partCost: kurus(600),
        cost: kurus(600),
        margin: kurus(300) - kurus(600),
        uncostedLines: 0,
      });
      // The stock moved only for the checked line.
      expect(w.service.issuedParts({ workOrderId: unchecked.id })).toEqual([]);
      expect(fresh(w, line.id).stockCost).toBe(lira(200));
    });

  test("the average is taken on completion, again after a reopening, and goes on a cancellation", () => {
    const w = open();
    const yag = w.product("YAG");
    w.receive(yag, 1, 100);
    const wo = w.order();
    const line = w.part(wo.id, yag, 2, OFF);
    const rejected = w.part(wo.id, yag, 1, {
      ...OFF,
      approvalStatus: "rejected",
    });
    const removed = w.part(wo.id, yag, 1, OFF);
    w.service.removeLine({ id: removed.id, version: removed.version });
    w.step(wo.id, "start");
    // Goods at another price before "Hazır" move the average the line takes.
    w.receive(yag, 1, 300);
    w.step(wo.id, "complete");
    expect(fresh(w, line.id).stockCost).toBe(lira(200));
    expect(fresh(w, rejected.id).stockCost).toBeNull();
    expect(costed(w, wo.id).partCost).toBe(kurus(400));
    w.step(wo.id, "reopen", "Eksik iş");
    // Reopened, the line keeps its cost until the next completion takes the average again.
    expect(costed(w, wo.id).partCost).toBe(kurus(400));
    w.receive(yag, 2, 500);
    w.step(wo.id, "complete");
    expect(fresh(w, line.id).stockCost).toBe(lira(350));
    w.step(wo.id, "reopen", "Eksik iş");
    // Turned on, the issue takes over: the recorded cost goes on the next completion.
    const on = fresh(w, line.id);
    w.service.updateLine({ id: on.id, version: on.version, deductStock: true });
    w.step(wo.id, "complete");
    expect(fresh(w, line.id).stockCost).toBeNull();
    expect(costed(w, wo.id).partCost).toBe(kurus(700));
  });

  test("a cancellation clears the recorded cost", () => {
    const w = open();
    const yag = w.product("YAG");
    w.receive(yag, 1, 100);
    const wo = w.order();
    const line = w.part(wo.id, yag, 1, OFF);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(fresh(w, line.id).stockCost).toBe(lira(100));
    w.step(wo.id, "reopen", "Eksik iş");
    w.step(wo.id, "cancel", "Müşteri vazgeçti");
    expect(fresh(w, line.id).stockCost).toBeNull();
    expect(costed(w, wo.id).partCost).toBe(0);
  });
});
