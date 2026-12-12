import { describe, expect, test } from "vitest";

import {
  compileWorkOrderWorkflows,
  computeTotal,
  COVERAGE_TYPES,
  LINE_KINDS,
  WORK_ORDER_TEXTS,
  workOrderDefinition,
} from "../../lib/index";
import type { WorkOrderRequirement } from "../../lib/index";

// Engine contract E1 (the service engine doc §7.3): the external service kind,
// the free revisit coverage and the host's requirements on the package's flows.

describe("the external service kind and the free revisit coverage", () => {
  test("the closed lists and their Turkish names", () => {
    expect(LINE_KINDS).toContain("external_service");
    expect(COVERAGE_TYPES).toContain("free_revisit");
    expect(WORK_ORDER_TEXTS.kinds.external_service).toBe("Dış servis");
    expect(WORK_ORDER_TEXTS.coverage.free_revisit).toBe(
      "Ücretsiz tekrar ziyaret"
    );
  });

  test("an external service line counts apart in the total, only when counted", () => {
    const line = (over: Partial<Parameters<typeof computeTotal>[0][0]>) => ({
      kind: "external_service" as const,
      approvalStatus: "not_required" as const,
      quantity: 10_000,
      unitPrice: 1_000_000,
      discountRate: 0,
      vatRate: 2000,
      coverageIncluded: false,
      ...over,
    });
    const total = computeTotal(
      [
        line({}),
        line({ approvalStatus: "approved", discountRate: 1000 }),
        line({ approvalStatus: "pending" }),
        line({ kind: "labour" }),
      ],
      "TRY"
    );
    expect(total).toMatchObject({
      externalServiceNet: 19_000,
      labourNet: 10_000,
      net: 29_000,
      uncoveredNet: 29_000,
      pendingNet: 10_000,
      vat: 5800,
    });
    expect(computeTotal([], "TRY").externalServiceNet).toBe(0);
  });
});

describe("the host's requirements on the flows", () => {
  const requirements: WorkOrderRequirement[] = [
    { key: "service.visit_complete", transitions: ["complete"] },
    { key: "service.expert_approved", transitions: ["start", "resume"] },
    {
      key: "service.open_safekeeping",
      transitions: ["close"],
      message: "Açık emanet var.",
    },
    { key: "paket.ikame", transitions: ["set_out", "close"] },
  ];

  test("each joins the transitions it names, after the package's own", () => {
    const [field, workshop] = compileWorkOrderWorkflows(
      {},
      { hostRequirements: requirements }
    );
    const keysOf = (flow: typeof field, key: string) =>
      flow.transitions.find((t) => t.key === key)?.requires;
    for (const flow of [field, workshop]) {
      expect(keysOf(flow, "complete")?.map((r) => r.key)).toEqual([
        "workorder.no_pending_approval",
        "workorder.required_form",
        "service.visit_complete",
      ]);
      expect(keysOf(flow, "start")?.map((r) => r.key)).toEqual([
        "service.expert_approved",
      ]);
      expect(keysOf(flow, "resume")?.map((r) => r.key)).toEqual([
        "service.expert_approved",
      ]);
      expect(keysOf(flow, "close")).toEqual([
        {
          key: "service.open_safekeeping",
          params: {},
          message: "Açık emanet var.",
        },
        { key: "paket.ikame", params: {}, message: null },
      ]);
      expect(keysOf(flow, "deliver")).toEqual([]);
    }
    // The workshop flow has no `set_out`: the requirement is skipped there, kept in the field.
    expect(keysOf(field, "set_out")?.map((r) => r.key)).toEqual([
      "paket.ikame",
    ]);
    expect(workshop.transitions.some((t) => t.key === "set_out")).toBe(false);
    // Without requirements the definition is as before.
    expect(
      workOrderDefinition(true).transitions.find((t) => t.key === "start")
        ?.requires
    ).toBeUndefined();
  });

  test("a requirement that is not one is a programmer's mistake", () => {
    const bad = (requirement: WorkOrderRequirement) => () =>
      workOrderDefinition(false, {}, [requirement]);
    expect(bad({ key: "", transitions: ["close"] })).toThrow(TypeError);
    expect(
      bad({ key: "workorder.no_pending_approval", transitions: ["close"] })
    ).toThrow(TypeError);
    expect(
      bad({ key: "workorder.required_form", transitions: ["close"] })
    ).toThrow(TypeError);
    expect(bad({ key: "x.y", transitions: [] })).toThrow(TypeError);
    expect(bad({ key: "x.y", transitions: ["finish" as never] })).toThrow(
      TypeError
    );
    expect(() =>
      compileWorkOrderWorkflows(
        {},
        {
          hostRequirements: [
            { key: "x.y", transitions: ["close"] },
            { key: "x.y", transitions: ["start"] },
          ],
        }
      )
    ).toThrow(TypeError);
  });
});
