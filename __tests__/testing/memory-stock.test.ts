import { describe, expect, test } from "vitest";

import { createMemoryStock } from "../../lib/testing";

const V = "0193a3c4-7e21-7a3b-9c4d-000000000b01";
const W = "0193a3c4-7e21-7a3b-9c4d-000000000c01";
const X = "0193a3c4-7e21-7a3b-9c4d-000000000c02";
const line = (id: string) => ({ type: "workorder.line", id });

describe("the memory stock", () => {
  test("receipts at a weighted average cost, reservations, issues below zero", () => {
    const stock = createMemoryStock();
    expect(stock.onHand(V, W)).toBe(0);
    expect(stock.available(V, W)).toBe(0);
    expect(stock.averageCost?.(V)).toBe(0);
    stock.receive(V, W, 20_000, 1_000_000);
    stock.receive(V, X, 20_000, 2_000_000);
    expect(stock.averageCost?.(V)).toBe(1_500_000);
    stock.receive(V, W, 0);
    expect(stock.available(V, W)).toBe(20_000);
    stock.reserve({
      source: line("a"),
      variantId: V,
      warehouseId: W,
      quantity: 15_000,
    });
    stock.reserve({
      source: line("b"),
      variantId: V,
      warehouseId: X,
      quantity: 5_000,
    });
    expect(stock.available(V, W)).toBe(5_000);
    expect(stock.reservation(line("a"))).toMatchObject({
      quantity: 15_000,
      releasedAt: null,
    });
    expect(stock.reservation(line("z"))).toBeNull();
    expect(stock.release(line("a"))).toBe(true);
    expect(stock.release(line("a"))).toBe(false);
    expect(stock.release(line("z"))).toBe(false);
    expect(stock.available(V, W)).toBe(20_000);
    expect(
      stock.allocate({ variantId: V, warehouseId: W, quantity: 30_000 })
    ).toEqual({
      parts: [{ locationId: null, lotId: null, quantity: 30_000 }],
      missing: 0,
    });
    const order = { type: "workorder.work_order", id: "o" };
    const ids = stock.post(order, [
      {
        variantId: V,
        warehouseId: W,
        direction: -1,
        quantity: 30_000,
        kind: "issue",
        sourceLineId: "a",
        date: "2026-12-12",
      },
      {
        variantId: V,
        warehouseId: W,
        direction: 1,
        lotId: "L",
        locationId: "R",
        quantity: 5_000,
        kind: "sales_return",
        sourceLineId: "a",
        date: "2026-12-12",
      },
    ]);
    expect(ids).toHaveLength(2);
    expect(stock.onHand(V, W)).toBe(-5_000);
    expect(stock.movementsOf(order)).toMatchObject([
      {
        direction: -1,
        quantity: 30_000,
        unitCost: 1_500_000,
        locationId: null,
        lotId: null,
      },
      { direction: 1, locationId: "R", lotId: "L" },
    ]);
    expect(stock.movementsOf({ type: "x", id: "o" })).toEqual([]);
    expect(stock.movements()).toHaveLength(2);
    // A receipt into nothing on hand takes its own cost.
    const empty = createMemoryStock();
    empty.receive(V, W, 10_000, 70_000);
    empty.post(order, [
      {
        variantId: V,
        warehouseId: W,
        direction: -1,
        quantity: 20_000,
        kind: "issue",
        sourceLineId: "a",
        date: "2026-12-12",
      },
    ]);
    empty.receive(V, W, 10_000, 90_000);
    expect(empty.movements()[0]?.unitCost).toBe(70_000);
    const other = createMemoryStock();
    other.post(order, [
      {
        variantId: V,
        warehouseId: W,
        direction: -1,
        quantity: 1,
        kind: "issue",
        sourceLineId: "a",
        date: "2026-12-12",
      },
    ]);
    expect(other.movements()[0]?.unitCost).toBe(0);
    other.post(order, [
      {
        variantId: V,
        warehouseId: W,
        direction: 1,
        quantity: 1,
        kind: "sales_return",
      },
    ]);
    expect(other.movements()[1]?.sourceLineId).toBeNull();
  });
});
