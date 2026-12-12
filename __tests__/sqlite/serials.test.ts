import { afterEach, describe, expect, test } from "vitest";

import { caught, fieldsOf, openWorld, units } from "../support/world";
import type { World, WorldOptions } from "../support/world";

// A serial-tracked stocked part carries the stock's serial (`serial_id`, set through
// `assignLineSerial` by the engine's `parts.serial.assign`); its issue passes it, and a
// completion without it is refused `INVALID` on `serialId` (`serial_required`).

const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

const UNKNOWN = "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79";

describe("the stock serial of a part line", () => {
  test("without it the completion is refused; with it the issue carries it", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const first = w.serial(tel, "SN-1", 5000);
    w.serial(tel, "SN-2", 5000);
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    w.step(wo.id, "start");
    expect(caught(() => w.step(wo.id, "complete"))).toMatchObject({
      name: "WorkOrderError",
      code: "INVALID",
      fields: [{ field: "serialId" }],
      details: { reason: "serial_required", lineId: line.id },
    });
    expect(w.onHand(tel)).toBe(units(2));
    const assigned = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: first,
    });
    expect(assigned.serialId).toBe(first);
    w.step(wo.id, "complete");
    const issues = w.ledger.movementsOf({
      type: "workorder.work_order",
      id: wo.id,
    });
    expect(issues.map((m) => [m.kind, m.serialId])).toEqual([["issue", first]]);
    expect(w.ledger.serials.get(first as never)?.status).not.toBe("in_stock");
    expect(w.onHand(tel)).toBe(units(1));
  });

  test("another serial after a reopening: the old one comes back, the new one leaves", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const one = w.serial(tel, "SN-1");
    const two = w.serial(tel, "SN-2");
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    const set = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: one,
    });
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    w.step(wo.id, "reopen", "Yanlış cihaz");
    w.service.assignLineSerial({
      id: line.id,
      version: set.version,
      serialId: two,
    });
    w.step(wo.id, "complete");
    expect(
      w.ledger
        .movementsOf({ type: "workorder.work_order", id: wo.id })
        .map((m) => [m.kind, m.serialId])
    ).toEqual([
      ["issue", one],
      ["sales_return", one],
      ["issue", two],
    ]);
    expect(w.service.issuedParts({ workOrderId: wo.id })[0]?.quantity).toBe(
      units(1)
    );
  });

  test("refusals: a line the stock does not follow, another product's serial, unknown", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const kilif = w.product("KILIF", { tracking: "serial" });
    const theirs = w.serial(kilif, "K-1");
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    const labour = w.service.addLine({
      workOrderId: wo.id,
      kind: "labour",
      quantity: units(1),
    });
    const at = (id: string, version: number, serialId: unknown) =>
      fieldsOf(() =>
        w.service.assignLineSerial({ id, version, serialId } as never)
      );
    expect(at(labour.id, labour.version, theirs)).toEqual(["serialId"]);
    expect(at(line.id, line.version, theirs)).toEqual(["serialId"]);
    expect(at(line.id, line.version, UNKNOWN)).toEqual(["serialId"]);
    expect(at(line.id, line.version, "x")).toEqual(["serialId"]);
    expect(at(line.id, line.version, undefined)).toEqual(["serialId"]);
    const cleared = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: null,
    });
    expect(cleared.serialId).toBeNull();
    expect(
      caught(() =>
        w.service.assignLineSerial({ id: UNKNOWN, version: 1, serialId: null })
      )
    ).toMatchObject({ code: "NOT_FOUND" });
    expect(() => w.service.assignLineSerial(null as never)).toThrow(TypeError);
  });

  test("another card or a line the stock no longer follows lets the serial go", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const tablet = w.product("TABLET", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1");
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    const set = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: sn,
    });
    const noted = w.service.updateLine({
      id: line.id,
      version: set.version,
      note: "Ekran",
    });
    expect(noted.serialId).toBe(sn);
    const other = w.service.updateLine({
      id: line.id,
      version: noted.version,
      itemType: "product.variant",
      itemId: tablet,
    });
    expect(other.serialId).toBeNull();
    const again = w.service.assignLineSerial({
      id: line.id,
      version: other.version,
      serialId: null,
    });
    const labour = w.service.updateLine({
      id: line.id,
      version: again.version,
      kind: "labour",
    });
    expect(labour.serialId).toBeNull();
  });

  test("a moved line keeps its serial; a locked order refuses a new one", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1");
    const from = w.order();
    const to = w.order();
    const line = w.part(from.id, tel, 1);
    const set = w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: sn,
    });
    const moved = w.service.moveLine({
      id: line.id,
      version: set.version,
      toWorkOrderId: to.id,
      approvalStatus: "approved",
    });
    expect(moved.serialId).toBe(sn);
    w.step(to.id, "start");
    w.step(to.id, "complete");
    expect(
      caught(() =>
        w.service.assignLineSerial({
          id: moved.id,
          version: moved.version,
          serialId: null,
        })
      )
    ).toMatchObject({ code: "WRONG_STATUS" });
  });

  test("a line with a serial is one unit (serial_quantity)", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1");
    const wo = w.order();
    const two = w.part(wo.id, tel, 2);
    expect(
      caught(() =>
        w.service.assignLineSerial({
          id: two.id,
          version: two.version,
          serialId: sn,
        })
      )
    ).toMatchObject({
      code: "INVALID",
      fields: [{ field: "quantity" }],
      details: { reason: "serial_quantity", quantity: units(2) },
    });
    const one = w.service.updateLine({
      id: two.id,
      version: two.version,
      quantity: units(1),
    });
    const set = w.service.assignLineSerial({
      id: one.id,
      version: one.version,
      serialId: sn,
    });
    expect(
      caught(() =>
        w.service.updateLine({
          id: set.id,
          version: set.version,
          quantity: units(2),
        })
      )
    ).toMatchObject({ details: { reason: "serial_quantity" } });
    // Another card lets the serial go, and with it the rule.
    const tablet = w.product("TABLET");
    const other = w.service.updateLine({
      id: set.id,
      version: set.version,
      itemType: "product.variant",
      itemId: tablet,
      quantity: units(2),
    });
    expect(other).toMatchObject({ serialId: null, quantity: units(2) });
  });

  test("a hook that cannot read serials issues the serial from no location", () => {
    const w = open({ stock: "memory" });
    const tel = "0193a3c4-7e21-7a3b-9c4d-000000000b01";
    w.receive(tel, 1, 10);
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: UNKNOWN,
    });
    w.step(wo.id, "start");
    w.step(wo.id, "complete");
    expect(w.memory.movements()[0]).toMatchObject({
      serialId: UNKNOWN,
      locationId: null,
      lotId: null,
    });
  });
});
