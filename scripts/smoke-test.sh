#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers from npm, loads every entry
# by its published name as an ES module and as CommonJS, and runs real work through each: a
# migrated file where a work order with a part line reserves, is started and completed through
# @handijitcom/workflow, and issues the part from the memory stock. Run it after `npm run build`.
# Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npm install --ignore-scripts --no-audit --no-fund --loglevel=error \
  "$TARBALL" "@handijitcom/access@^1.0.0" "@handijitcom/app-kit@^1.0.0" \
  "@handijitcom/data@^2.1.0" "@handijitcom/date@^1.0.0" "@handijitcom/decimal@^1.0.0" \
  "@handijitcom/domain-party@^1.1.0" "@handijitcom/formula@^1.0.0" "@handijitcom/tr@^1.1.0" \
  "@handijitcom/tr-codes@^1.0.0" "@handijitcom/workflow@^1.0.0"

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { mergePermissions } from "@handijitcom/access";
import { createDataContext, migrateDataTables } from "@handijitcom/data/sqlite";
import { createPartyStore, migratePartySchema } from "@handijitcom/domain-party/sqlite";
import { compileWorkOrderWorkflows, computeTotal, WORK_ORDER_PERMISSIONS, WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { createWorkOrderService, migrateWorkOrderSchema } from "@handijitcom/domain-work-order/sqlite";
import { createMemoryStock } from "@handijitcom/domain-work-order/testing";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import { createWorkflowService, migrateWorkflowSchema } from "@handijitcom/workflow/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
migrateWorkflowSchema(db);
migrateWorkOrderSchema(db);
const data = createDataContext(db, { actor: () => "admin" });
const party = createPartyStore(data);
const stock = createMemoryStock();
let flow;
const service = createWorkOrderService(data, { workflow: () => flow, party, stock });
flow = createWorkflowService(data, {
  workflows: compileWorkOrderWorkflows(),
  permissions: { has: () => true },
  permissionRegistry: mergePermissions(WORKFLOW_PERMISSIONS, WORK_ORDER_PERMISSIONS),
  ...service.workflowParts,
});
const contact = party.contacts.save({ kind: "customer", name: "Ayşe" });
const customerAccountId = party.accounts.ensure(contact.id, "TRY").id;
const type = service.saveType({ code: "BAKIM", name: "Bakım" });
const variant = "0193a3c4-7e21-7a3b-9c4d-000000000b01";
const warehouse = "0193a3c4-7e21-7a3b-9c4d-000000000c01";
stock.receive(variant, warehouse, 20_000, 1_000_000);
const order = service.createWorkOrder({ typeId: type.id, customerAccountId });
const line = service.addLine({ workOrderId: order.id, kind: "part", itemType: "product.variant", itemId: variant, warehouseId: warehouse, quantity: 10_000, unitPrice: 2_000_000, vatRate: 2000 });
const ref = { subjectType: WORK_ORDER_TYPE, subjectId: order.id };
flow.transition("admin", { ...ref, transition: "start" });
flow.transition("admin", { ...ref, transition: "complete" });
if (
  service.lineStock({ id: line.id }).issued !== 10_000 ||
  stock.onHand(variant, warehouse) !== 10_000 ||
  service.getTotal({ workOrderId: order.id }).gross !== 24_000 ||
  service.getWorkOrder({ id: order.id }).status !== "completed" ||
  computeTotal([], "TRY").net !== 0
)
  throw new Error("ESM: the entries are broken");
db.close();
console.log("@handijitcom/domain-work-order and its /sqlite, /testing entries: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");
const { migrateDataTables } = require("@handijitcom/data/sqlite");
const { migratePartySchema } = require("@handijitcom/domain-party/sqlite");
const { lineNet, WorkOrderError } = require("@handijitcom/domain-work-order");
const { migrateWorkOrderSchema, WORK_ORDER_SCHEMA_VERSION } = require("@handijitcom/domain-work-order/sqlite");
const { createMemoryStock } = require("@handijitcom/domain-work-order/testing");

if (
  lineNet({ quantity: 10_000, unitPrice: 1_000_000, discountRate: 1000 }, "TRY") !== 9_000 ||
  new WorkOrderError("x", "BLOCKED").name !== "WorkOrderError"
)
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePartySchema(db);
if (migrateWorkOrderSchema(db).to !== WORK_ORDER_SCHEMA_VERSION) throw new Error("CJS: the sqlite entry is broken");
if (createMemoryStock().available("v", "w") !== 0) throw new Error("CJS: the testing entry is broken");
console.log("@handijitcom/domain-work-order and its /sqlite, /testing entries: CJS OK");
JS

node esm.mjs
node cjs.cjs
