import { afterEach, describe, expect, test } from "vitest";

import { caught, kurus, lira, openWorld, units } from "../support/world";
import type { World, WorldOptions } from "../support/world";

// The part reservation rules R1–R6 of the service engine (`workorder`, "Rezerv") over the real
// ledger (`@handijitcom/domain-stock`): R1 a line reserves when added and follows its quantity;
// R2 all or nothing, else "Sipariş edilecek"; R3 a rejection, a deferral, a removal and a
// cancellation let go; R4 goods arriving try the waiting lines again, oldest first; R5 a move
// hands the reservation to the new line; R6 the completion issues at the weighted average cost,
// a reopened and completed again order moves only the difference, a cancellation brings back
// what left. Under the `warn` policy the issue is written even when stock is short.

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const stockOf = (w: World, id: string) => w.service.lineStock({ id });

describe("R1: a part line reserves when added and follows its quantity", () => {
  test("added, raised, lowered, moved to another warehouse", () => {
    const w = open();
    const balata = w.product("BALATA");
    const other = w.ledger.warehouses.save({
      id: null,
      code: "ARC",
      name: "Araç",
    });
    w.receive(balata, 5, 250);
    w.receive(balata, 2, 250, { warehouseId: other });
    const wo = w.order();
    const line = w.part(wo.id, balata, 2);
    expect(stockOf(w, line.id)).toEqual({
      reserved: units(2),
      issued: 0,
      toOrder: false,
    });
    expect(w.reserved(balata)).toBe(units(2));
    const raised = w.service.updateLine({
      id: line.id,
      version: line.version,
      quantity: units(4),
    });
    expect(w.reserved(balata)).toBe(units(4));
    const lowered = w.service.updateLine({
      id: line.id,
      version: raised.version,
      quantity: units(1),
    });
    expect(w.reserved(balata)).toBe(units(1));
    w.service.updateLine({
      id: line.id,
      version: lowered.version,
      warehouseId: other,
    });
    expect(w.ledger.available(balata as never, other as never)).toBe(units(1));
    expect(w.ledger.available(balata as never, w.warehouse as never)).toBe(
      units(5)
    );
    // One reservation per line, whatever happened to it.
    const rows = w.db
      .prepare(
        "SELECT count(*) AS n FROM stock_reservation WHERE source_type = 'workorder.line' AND source_id = ?"
      )
      .get(line.id) as { n: number };
    expect(rows.n).toBe(1);
  });

  test("a line the stock does not follow holds nothing", () => {
    const w = open();
    const wo = w.order();
    const loose = w.service.addLine({
      workOrderId: wo.id,
      kind: "part",
      description: "Kelepçe",
      quantity: units(3),
    });
    const labour = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      description: "İşçilik",
      quantity: units(1),
    });
    expect(stockOf(w, loose.id)).toBeNull();
    expect(stockOf(w, labour.id)).toBeNull();
  });
});

describe("R2: all or nothing", () => {
  test("short stock reserves nothing and the line is to order", () => {
    const w = open();
    const filtre = w.product("FILTRE");
    w.receive(filtre, 1, 100);
    const wo = w.order();
    const line = w.part(wo.id, filtre, 2);
    expect(stockOf(w, line.id)).toEqual({
      reserved: 0,
      issued: 0,
      toOrder: true,
    });
    expect(w.reserved(filtre)).toBe(0);
    // A rise past the stock lets go of what the line held.
    const fits = w.part(wo.id, filtre, 1);
    expect(w.reserved(filtre)).toBe(units(1));
    w.service.updateLine({
      id: fits.id,
      version: fits.version,
      quantity: units(3),
    });
    expect(stockOf(w, fits.id)).toMatchObject({ reserved: 0, toOrder: true });
  });
});

describe("R3: a rejection, a deferral, a removal and a cancellation let go", () => {
  test("each releases the line's reservation; approving again reserves", () => {
    const w = open();
    const yag = w.product("YAG");
    w.receive(yag, 10, 50);
    const wo = w.order();
    const a = w.part(wo.id, yag, 1, { approvalStatus: "pending" });
    const b = w.part(wo.id, yag, 2);
    const c = w.part(wo.id, yag, 3);
    expect(w.reserved(yag)).toBe(units(6));
    const rejected = w.service.setLineApproval({
      id: a.id,
      version: a.version,
      status: "rejected",
    });
    expect(w.reserved(yag)).toBe(units(5));
    w.service.setLineApproval({
      id: a.id,
      version: rejected.version,
      status: "approved",
    });
    expect(w.reserved(yag)).toBe(units(6));
    w.service.setLineApproval({
      id: b.id,
      version: b.version,
      status: "deferred",
      deferUrgency: "soon",
      deferUntil: "2027-03-01",
    });
    expect(w.reserved(yag)).toBe(units(4));
    w.service.removeLine({ id: c.id, version: c.version });
    expect(w.reserved(yag)).toBe(units(1));
    w.step(wo.id, "cancel", "Müşteri vazgeçti");
    expect(w.reserved(yag)).toBe(0);
    expect(w.onHand(yag)).toBe(units(10));
  });
});

describe("R4: goods arriving try the waiting lines again, oldest first", () => {
  test("the first waiting line takes what came; the next waits", () => {
    const w = open();
    const disk = w.product("DISK");
    const first = w.order();
    const second = w.order();
    const one = w.part(first.id, disk, 2);
    const two = w.part(second.id, disk, 2);
    expect(w.service.retryReservations()).toBe(0);
    w.receive(disk, 3, 400);
    expect(w.service.retryReservations({ itemId: disk })).toBe(1);
    expect(stockOf(w, one.id)?.reserved).toBe(units(2));
    expect(stockOf(w, two.id)).toMatchObject({ reserved: 0, toOrder: true });
    w.receive(disk, 1, 400);
    expect(
      w.service.retryReservations({ itemId: disk, warehouseId: w.warehouse })
    ).toBe(1);
    expect(stockOf(w, two.id)?.reserved).toBe(units(2));
  });
});

describe("R5: a move hands the reservation to the new line", () => {
  test("the source changes, no second reservation opens", () => {
    const w = open();
    const amortisor = w.product("AMORTISOR");
    w.receive(amortisor, 2, 1500);
    const from = w.order();
    const to = w.order();
    const line = w.part(from.id, amortisor, 2);
    const moved = w.service.moveLine({
      id: line.id,
      version: line.version,
      toWorkOrderId: to.id,
    });
    expect(w.reserved(amortisor)).toBe(units(2));
    expect(stockOf(w, moved.id)?.reserved).toBe(units(2));
    expect(w.service.getLine({ id: line.id })).toBeNull();
    const holding = w.db
      .prepare(
        "SELECT source_id FROM stock_reservation WHERE released_at IS NULL AND quantity > 0"
      )
      .all() as { source_id: string }[];
    expect(holding.map((row) => row.source_id)).toEqual([moved.id]);
  });

  test("a deferred line brought in reserves anew in the target", () => {
    const w = open();
    const lastik = w.product("LASTIK");
    w.receive(lastik, 4, 900);
    const first = w.order();
    const line = w.part(first.id, lastik, 4, {
      approvalStatus: "deferred",
      deferUrgency: "watch",
      deferUntil: "2027-04-01",
    });
    expect(w.reserved(lastik)).toBe(0);
    const later = w.order();
    const moved = w.service.moveLine({
      id: line.id,
      version: line.version,
      toWorkOrderId: later.id,
      approvalStatus: "approved",
    });
    expect(stockOf(w, moved.id)?.reserved).toBe(units(4));
  });
});

describe("R6: the completion issues; reopen moves the difference; cancel brings back", () => {
  test("counted stocked lines leave at the weighted average cost", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 2, 200);
    w.receive(balata, 2, 300);
    const wo = w.order();
    const line = w.part(wo.id, balata, 3);
    w.part(wo.id, balata, 1, {
      approvalStatus: "deferred",
      deferUrgency: "soon",
      deferUntil: "2027-02-01",
    });
    w.step(wo.id, "start");
    const done = w.step(wo.id, "complete");
    expect(done).toMatchObject({
      status: "completed",
      completedOn: "2026-12-12",
    });
    expect(w.service.issuedParts({ workOrderId: wo.id })).toEqual([
      {
        lineId: line.id,
        itemId: balata,
        warehouseId: w.warehouse,
        quantity: units(3),
        cost: kurus(750),
      },
    ]);
    expect(w.onHand(balata)).toBe(units(1));
    expect(w.reserved(balata)).toBe(0);
    expect(stockOf(w, line.id)).toEqual({
      reserved: 0,
      issued: units(3),
      toOrder: false,
    });
  });

  test("reopened and completed again: only the difference moves", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 10, 100);
    const wo = w.order();
    const line = w.part(wo.id, balata, 4);
    const drop = w.part(wo.id, balata, 1);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(5));
    w.step(wo.id, "reopen", "Eksik parça");
    // Reopened: what left stays out; nothing is reserved twice.
    expect(w.reserved(balata)).toBe(0);
    const fresh = w.service.getLine({ id: line.id });
    w.service.updateLine({
      id: line.id,
      version: fresh?.version as number,
      quantity: units(2),
    });
    const gone = w.service.getLine({ id: drop.id });
    w.service.removeLine({ id: drop.id, version: gone?.version as number });
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(units(8));
    const kinds = w.ledger
      .movementsOf({ type: "workorder.work_order", id: wo.id })
      .map((m) => `${m.kind}:${m.direction * m.quantity}`);
    expect(kinds).toEqual([
      `issue:-${units(4)}`,
      `issue:-${units(1)}`,
      `sales_return:${units(2)}`,
      `sales_return:${units(1)}`,
    ]);
  });

  test("a reopened order cancelled brings back everything", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 3, 100);
    const wo = w.order();
    w.part(wo.id, balata, 3);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    w.step(wo.id, "reopen", "Yanlış iş emri");
    w.step(wo.id, "cancel", "İptal");
    expect(w.onHand(balata)).toBe(units(3));
    expect(w.service.issuedParts({ workOrderId: wo.id })).toEqual([]);
  });

  test("short ordinary stock is issued below zero; lots never go below zero", () => {
    const w = open();
    const balata = w.product("BALATA");
    w.receive(balata, 1, 100);
    const wo = w.order();
    const line = w.part(wo.id, balata, 3);
    expect(stockOf(w, line.id)?.toOrder).toBe(true);
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.onHand(balata)).toBe(-units(2));

    const ilac = w.product("KIMYASAL", { tracking: "lot" });
    w.receive(ilac, 1, 100, { lotId: w.lot(ilac, "L1") });
    const second = w.order();
    w.part(second.id, ilac, 2);
    w.step(second.id, "start");
    const refused = caught(() => w.step(second.id, "complete"));
    expect(refused).toMatchObject({
      name: "WorkOrderError",
      code: "BLOCKED",
      details: { reason: "negative_stock" },
    });
    expect(w.service.getWorkOrder({ id: second.id })?.status).toBe(
      "in_progress"
    );
    expect(w.onHand(ilac)).toBe(units(1));
  });

  test("the `forbid` policy refuses a short completion (BLOCKED, negative_stock)", () => {
    const w = open({ policy: "forbid" });
    const balata = w.product("BALATA");
    const wo = w.order();
    w.part(wo.id, balata, 1);
    w.step(wo.id, "start");
    expect(caught(() => w.step(wo.id, "complete"))).toMatchObject({
      name: "StockError",
      code: "BLOCKED",
      details: { reason: "negative_stock" },
    });
  });

  test("a locked period refuses the stock's day (PERIOD_LOCKED)", () => {
    const w = open({
      hooks: { isPeriodLocked: (day) => day === "2026-12-12" },
    });
    const balata = w.product("BALATA");
    w.receive(balata, 1, lira(1) / 10_000);
    const wo = w.order();
    w.part(wo.id, balata, 1);
    w.step(wo.id, "start");
    expect(caught(() => w.step(wo.id, "complete"))).toMatchObject({
      name: "WorkOrderError",
      code: "PERIOD_LOCKED",
      details: { reason: "periodLocked", day: "2026-12-12" },
    });
    // An order that moves no stock is not asked.
    const empty = w.order();
    w.step(empty.id, "start");
    expect(w.step(empty.id, "complete").status).toBe("completed");
  });
});
