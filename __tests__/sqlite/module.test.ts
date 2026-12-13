import { DatabaseSync } from "node:sqlite";

import {
  migrateDataTables,
  migrateModule,
  moduleSchemaVersion,
} from "@handijitcom/data/sqlite";
import { describe, expect, test } from "vitest";

import {
  WORK_ORDER_MODULE,
  WORK_ORDER_SCHEMA_VERSION,
  WORK_ORDER_TABLES,
} from "../../lib/sqlite";

describe("WORK_ORDER_MODULE", () => {
  test("should declare the module an engine's migration chain takes, frozen", () => {
    expect(WORK_ORDER_MODULE.name).toBe("workorder");
    expect(WORK_ORDER_MODULE.layer).toBe("domain");
    expect(WORK_ORDER_MODULE.after).toEqual(["party"]);
    expect(WORK_ORDER_MODULE.tables).toEqual(Object.values(WORK_ORDER_TABLES));
    expect(WORK_ORDER_MODULE.steps).toHaveLength(WORK_ORDER_SCHEMA_VERSION);
    expect(
      WORK_ORDER_MODULE.tables.every((table) => table.prefix === "workorder_")
    ).toBe(true);
    for (const part of [
      WORK_ORDER_MODULE,
      WORK_ORDER_MODULE.tables,
      WORK_ORDER_MODULE.after,
    ])
      expect(Object.isFrozen(part)).toBe(true);
  });

  test("should bring a new file to the package's version with its steps", () => {
    const db = new DatabaseSync(":memory:");
    migrateDataTables(db);
    expect(
      migrateModule(db, {
        name: WORK_ORDER_MODULE.name,
        steps: WORK_ORDER_MODULE.steps,
      })
    ).toEqual({ from: 0, to: WORK_ORDER_SCHEMA_VERSION });
    expect(moduleSchemaVersion(db, "workorder")).toBe(
      WORK_ORDER_SCHEMA_VERSION
    );
    db.close();
  });
});
