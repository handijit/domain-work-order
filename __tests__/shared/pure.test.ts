import { describe, expect, test } from "vitest";

import {
  computeTotal,
  createWorkOrderClient,
  createWorkOrderDispatcher,
  defaultRepeatKeys,
  isCounted,
  isLocked,
  isReserving,
  isWorkOrderError,
  isWorkOrderErrorCode,
  isWorkOrderMethod,
  lineNet,
  reviveWorkOrderError,
  WORK_ORDER_METHODS,
  WORK_ORDER_PERMISSIONS,
  WORK_ORDER_REFUSAL_CODES,
  WORK_ORDER_TEXTS,
  WORK_ORDER_WRITE_METHODS,
  WorkOrderError,
  workOrderError,
  withWorkOrderTexts,
} from "../../lib/index";
import type { TotalLine, WorkOrderApi } from "../../lib/index";

const line = (extra: Partial<TotalLine> = {}): TotalLine => ({
  kind: "labour",
  quantity: 10_000,
  unitPrice: 1_000_000,
  discountRate: 0,
  vatRate: 2000,
  approvalStatus: "not_required",
  coverageIncluded: true,
  ...extra,
});

describe("a line's net and a work order's total", () => {
  test("net: quantity × price to the currency's minor unit, less the discount", () => {
    expect(lineNet(line(), "TRY")).toBe(10_000);
    // 1.5 × 33.3333 = 49.99995 → 50.00; 12.5 % off → 43.75.
    expect(
      lineNet(
        line({ quantity: 15_000, unitPrice: 333_333, discountRate: 1250 }),
        "TRY"
      )
    ).toBe(4375);
    // JPY has no minor unit, KWD three digits.
    expect(lineNet(line({ unitPrice: 1_234_567 }), "JPY")).toBe(123);
    expect(lineNet(line({ unitPrice: 1_234_567 }), "KWD")).toBe(123_457);
  });

  test("only not_required and approved lines count; VAT once per rate", () => {
    const total = computeTotal(
      [
        line({ unitPrice: 333_333 }),
        line({ unitPrice: 333_333, approvalStatus: "approved" }),
        line({ kind: "part", vatRate: 1000, coverageIncluded: false }),
        line({ approvalStatus: "pending" }),
        line({ approvalStatus: "deferred", unitPrice: 20_000 }),
        line({ approvalStatus: "rejected", unitPrice: 30_000 }),
      ],
      "TRY"
    );
    expect(total).toMatchObject({
      lineCount: 6,
      labourNet: 6666,
      partNet: 10_000,
      net: 16_666,
      // 20 % of 66.66 = 13.332 → 13.33; 10 % of 100 = 10.
      vat: 2333,
      gross: 18_999,
      coveredNet: 6666,
      uncoveredNet: 10_000,
      pendingCount: 1,
      pendingNet: 10_000,
      deferredNet: 200,
      rejectedNet: 300,
    });
    expect(total.vatByRate).toEqual([
      { rate: 1000, base: 10_000, vat: 1000 },
      { rate: 2000, base: 6666, vat: 1333 },
    ]);
  });

  test("the predicates", () => {
    expect(isCounted("approved")).toBe(true);
    expect(isCounted("pending")).toBe(false);
    expect(isReserving("pending")).toBe(true);
    expect(isReserving("deferred")).toBe(false);
    expect(isLocked("completed")).toBe(true);
    expect(isLocked("in_progress")).toBe(false);
  });

  test("repeat keys: the category and each carded part, once each", () => {
    expect(
      defaultRepeatKeys({
        complaintCategory: "fren",
        lines: [
          { kind: "part", itemType: "product.variant", itemId: "v1" },
          { kind: "part", itemType: "product.variant", itemId: "v1" },
          { kind: "part", itemType: null, itemId: null },
          { kind: "labour", itemType: "product.variant", itemId: "v2" },
        ],
      })
    ).toEqual(["category:fren", "item:product.variant:v1"]);
    expect(defaultRepeatKeys({ complaintCategory: null, lines: [] })).toEqual(
      []
    );
  });
});

describe("errors, texts and permissions", () => {
  test("a refusal's code, reason and details", () => {
    expect(Object.keys(WORK_ORDER_REFUSAL_CODES)).toHaveLength(12);
    const error = workOrderError("locked", "kilitli", {
      details: { state: "closed" },
    });
    expect(error).toBeInstanceOf(WorkOrderError);
    expect(error).toMatchObject({
      name: "WorkOrderError",
      code: "WRONG_STATUS",
      fields: [],
      details: { reason: "locked", state: "closed" },
    });
    expect(
      workOrderError("invalid", "x", {
        fields: [{ field: "a", message: "b" }],
      })
    ).toMatchObject({ code: "INVALID", fields: [{ field: "a" }] });
    expect(new WorkOrderError("x", "BLOCKED").details).toEqual({});
    expect(isWorkOrderError(error)).toBe(true);
    expect(isWorkOrderError(new Error("x"))).toBe(false);
    expect(isWorkOrderErrorCode("PERIOD_LOCKED")).toBe(true);
    expect(isWorkOrderErrorCode("LOCKED")).toBe(false);
    expect(isWorkOrderErrorCode(1)).toBe(false);
    const revived = reviveWorkOrderError({
      name: "WorkOrderError",
      code: "BLOCKED",
      message: "m",
      fields: [],
      details: { reason: "typeInUse" },
    });
    expect(revived).toBeInstanceOf(WorkOrderError);
    expect(revived.details).toEqual({ reason: "typeInUse" });
  });

  test("every text, and a program's words over them", () => {
    const f = WORK_ORDER_TEXTS.fields;
    expect(f.text(10)).toBe("En çok 10 karakter olabilir.");
    expect(f.codeTaken("IE1")).toContain("IE1");
    expect(f.wholeFrom(0)).toContain("0");
    expect(f.choice(["a", "b"])).toContain("a, b");
    const r = WORK_ORDER_TEXTS.refusals;
    expect(r.locked("Kapandı")).toContain("Kapandı");
    expect(r.typeInUse(2)).toContain("2");
    expect(r.typeFlowInUse(3)).toContain("3");
    expect(r.removeState("Planlandı")).toContain("Planlandı");
    expect(r.pendingApprovals(4)).toContain("4");
    expect(r.periodLocked("2026-12-12")).toContain("2026-12-12");
    const texts = withWorkOrderTexts({
      states: { open: "Yeni" },
      errors: { BLOCKED: "Olmaz." },
    });
    expect(texts.states.open).toBe("Yeni");
    expect(texts.states.closed).toBe("Kapandı");
    expect(texts.errors.BLOCKED).toBe("Olmaz.");
    expect(withWorkOrderTexts()).toEqual(WORK_ORDER_TEXTS);
    expect(WORK_ORDER_PERMISSIONS.keys).toEqual(["workorder.reopen"]);
  });
});

describe("the service bridge", () => {
  test("a page's calls reach the service; writes stop while read-only", async () => {
    expect(WORK_ORDER_METHODS).toHaveLength(32);
    expect(WORK_ORDER_WRITE_METHODS[0]).toBe("saveType");
    expect(WORK_ORDER_WRITE_METHODS).not.toContain("getTotal");
    expect(isWorkOrderMethod("addLine")).toBe(true);
    expect(isWorkOrderMethod("rebuildTotals")).toBe(false);
    expect(isWorkOrderMethod(7)).toBe(false);
    const actors: string[] = [];
    const service = {
      getType: ({ id }: { id: string }) => ({ id }),
      removeType: () => {
        throw workOrderError("typeInUse", "Kullanımda.", {
          details: { count: 2 },
        });
      },
    } as unknown as WorkOrderApi;
    let readOnly = false;
    const dispatch = createWorkOrderDispatcher(
      (actor) => {
        actors.push(actor);
        return service;
      },
      { readOnly: () => readOnly }
    );
    const client = createWorkOrderClient(async (method, args) =>
      structuredClone(await dispatch(method, structuredClone(args), "ayse"))
    );
    expect(await client.getType({ id: "x" })).toEqual({ id: "x" });
    const error = await client
      .removeType({ id: "x", version: 1 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorkOrderError);
    expect(error).toMatchObject({
      code: "BLOCKED",
      details: { reason: "typeInUse", count: 2 },
    });
    readOnly = true;
    await expect(
      client.removeType({ id: "x", version: 1 })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    expect(actors).toEqual(["ayse", "ayse"]);
    const plain = createWorkOrderDispatcher(() => service);
    expect(await plain("getType", [{ id: "y" }], "ayse")).toMatchObject({
      ok: true,
    });
  });
});
