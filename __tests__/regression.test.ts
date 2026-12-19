import { afterEach, describe, expect, test } from "vitest";

import { caught, openWorld, units } from "./support/world";
import type { World, WorldOptions } from "./support/world";

// Each test names a fault of the archived @handijit/domain-work-order 0.1.2 that 1.0.0 fixes; it
// fails when the fix is reverted.
const opened: World[] = [];
const open = (options: WorldOptions = {}): World => {
  const world = openWorld(options);
  opened.push(world);
  return world;
};
afterEach(() => {
  for (const world of opened.splice(0)) world.close();
});

describe("1.0.0", () => {
  test("negative stock: a completion short of ordinary stock was refused under the engine's warn policy", () => {
    // The archive posted the issue without `allowNegative`, so the ledger's `warn` policy asked
    // for a confirmation nobody could give and the order could not be completed.
    const w = open({ policy: "warn" });
    const balata = w.product("BALATA");
    w.receive(balata, 1, 100);
    const wo = w.order();
    w.part(wo.id, balata, 2);
    w.step(wo.id, "start");
    expect(w.step(wo.id, "complete").status).toBe("completed");
    expect(w.onHand(balata)).toBe(-units(1));
    expect(w.service.issuedParts({ workOrderId: wo.id })[0]?.quantity).toBe(
      units(2)
    );
  });

  test("a warehouse cleared on a change and given back by the hook was written empty", () => {
    // The archive compared the hook's warehouse with the stored one, found them equal and kept
    // the input's null: the carded part lost its warehouse and its reservation.
    const w = open({ hooks: { defaultWarehouse: () => van } });
    const van = w.ledger.warehouses.save({
      id: null,
      code: "ARC",
      name: "Araç",
    });
    const balata = w.product("BALATA");
    w.receive(balata, 1, 100, { warehouseId: van });
    const wo = w.order();
    const line = w.part(wo.id, balata, 1, { warehouseId: undefined });
    const changed = w.service.updateLine({
      id: line.id,
      version: line.version,
      warehouseId: null,
    });
    expect(changed.warehouseId).toBe(van);
    expect(w.service.lineStock({ id: line.id })).toEqual({
      reserved: units(1),
      issued: 0,
      toOrder: false,
    });
  });

  test("a serial-tracked part was issued without its serial, so the ledger refused every completion", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1");
    const wo = w.order();
    const line = w.part(wo.id, tel, 1);
    w.service.assignLineSerial({
      id: line.id,
      version: line.version,
      serialId: sn,
    });
    w.step(wo.id, "start");
    expect(w.step(wo.id, "complete").status).toBe("completed");
    expect(w.onHand(tel)).toBe(0);
  });

  test("an unknown location crashed on the file's foreign key instead of naming the field", () => {
    const w = open();
    expect(
      caught(() =>
        w.order({ locationId: "0193a3c4-7e21-7a3b-9c4d-2f1e0b9a8c79" })
      )
    ).toMatchObject({
      name: "WorkOrderError",
      code: "INVALID",
      fields: [{ field: "locationId" }],
    });
  });

  test("a lot-tracked part short on completion was refused as a missing lot, not as negative stock", () => {
    const w = open();
    const kimyasal = w.product("KIMYASAL", { tracking: "lot" });
    const wo = w.order();
    w.part(wo.id, kimyasal, 1);
    w.step(wo.id, "start");
    expect(caught(() => w.step(wo.id, "complete"))).toMatchObject({
      code: "BLOCKED",
      details: { reason: "negative_stock" },
    });
  });

  test("a serial-tracked line of two units took one serial and the ledger refused its issue", () => {
    const w = open();
    const tel = w.product("TEL", { tracking: "serial" });
    const sn = w.serial(tel, "SN-1");
    const wo = w.order();
    const line = w.part(wo.id, tel, 2);
    expect(
      caught(() =>
        w.service.assignLineSerial({
          id: line.id,
          version: line.version,
          serialId: sn,
        })
      )
    ).toMatchObject({
      code: "INVALID",
      details: { reason: "serial_quantity" },
    });
  });
});
