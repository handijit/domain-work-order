import { describe, expect, test } from "vitest";

import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

// The entries' public contract: what each one exports, by name.
const EXPECTED = {
  index: [
    "APPROVAL_STATUSES",
    "COUNTED_APPROVALS",
    "COVERAGE_TYPES",
    "DEFAULT_NUMBERING",
    "DEFAULT_REPEAT_WINDOW_DAYS",
    "DEFERRED_OUTCOMES",
    "DEFER_URGENCIES",
    "FIELD_FLOW",
    "LINE_KINDS",
    "LINE_TYPE",
    "LOCKED_STATES",
    "NO_PENDING_APPROVAL",
    "PAYER_REQUIRED",
    "REOPEN_PERMISSION",
    "REQUIRED_FORM",
    "RESERVING_APPROVALS",
    "SHORT_NAME",
    "SIDE_STATES",
    "WORKSHOP_FLOW",
    "WORK_ORDER_ERROR_REVIVERS",
    "WORK_ORDER_METHODS",
    "WORK_ORDER_PERMISSIONS",
    "WORK_ORDER_REFUSAL_CODES",
    "WORK_ORDER_STATES",
    "WORK_ORDER_TEXTS",
    "WORK_ORDER_TRANSITIONS",
    "WORK_ORDER_TYPE",
    "WORK_ORDER_WRITE_METHODS",
    "WorkOrderError",
    "compileWorkOrderWorkflows",
    "computeTotal",
    "createWorkOrderClient",
    "createWorkOrderDispatcher",
    "defaultRepeatKeys",
    "isCounted",
    "isLocked",
    "isReserving",
    "isWorkOrderError",
    "isWorkOrderErrorCode",
    "isWorkOrderMethod",
    "lineNet",
    "reviveWorkOrderError",
    "withWorkOrderTexts",
    "workOrderDefinition",
    "workOrderError",
  ],
  sqlite: [
    "WORK_ORDER_MODULE",
    "WORK_ORDER_SCHEMA_V1_SQL",
    "WORK_ORDER_SCHEMA_VERSION",
    "WORK_ORDER_TABLES",
    "createWorkOrderService",
    "migrateWorkOrderSchema",
    "workOrderSchemaVersion",
  ],
  testing: ["createMemoryStock"],
};

describe("the entries", () => {
  test("export exactly their contract", () => {
    expect(Object.keys(pure).sort()).toEqual(EXPECTED.index);
    expect(Object.keys(sqlite).sort()).toEqual(EXPECTED.sqlite);
    expect(Object.keys(testing).sort()).toEqual(EXPECTED.testing);
  });

  test("the names of the data contract", () => {
    expect(pure.SHORT_NAME).toBe("workorder");
    expect(pure.WORK_ORDER_TYPE).toBe("workorder.work_order");
    expect(pure.LINE_TYPE).toBe("workorder.line");
    expect(pure.WORK_ORDER_STATES).toHaveLength(11);
    expect(pure.DEFAULT_NUMBERING).toEqual({ prefix: "IE", width: 6 });
    expect(pure.DEFAULT_REPEAT_WINDOW_DAYS).toBe(90);
  });
});
