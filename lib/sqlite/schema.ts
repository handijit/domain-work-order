import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type { SqlConnection, Transaction } from "@handijitcom/data/sqlite";

import { WORK_ORDER_TABLES } from "./tables";

/** The module's short name (ORTAK §2): its tables are `workorder_…`, its version `workorder_schema`. */
const NAME = "workorder";

const list = (values: readonly string[]): string =>
  values.map((value) => `'${value}'`).join(", ");

const STATES = list([
  "open",
  "planned",
  "en_route",
  "in_progress",
  "awaiting_approval",
  "awaiting_parts",
  "at_external_service",
  "completed",
  "delivered",
  "closed",
  "cancelled",
]);

/**
 * The one schema step of the work order tables (ORTAK §2, §3; `WORK_ORDER_TABLES` declares them).
 *
 * - `workorder_type` (main): types, code unique among live rows.
 * - `workorder_work_order` (main): orders, number unique among live rows; the customer and the
 *   payer are `@handijitcom/domain-party`'s accounts (a foreign key along the dependency, ORTAK §2), so
 *   `migratePartySchema` runs first.
 * - `workorder_coverage` (main): one per order among live rows; a free revisit has no payer,
 *   cap or deductible.
 * - `workorder_line` (main): lines; a deferred line keeps its urgency, day and outcome, a moved
 *   one the line it went to; a line the stock does not follow may carry its unit cost.
 * - `workorder_total` (derived): one row per order, rebuilt from its lines.
 */
const WORK_ORDER_SCHEMA_V1_SQL = `
CREATE TABLE workorder_type (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  name TEXT NOT NULL,
  stage_set TEXT,
  form_template_ref TEXT,
  default_duration_min INTEGER CHECK (default_duration_min IS NULL OR default_duration_min >= 0),
  coverage_required INTEGER NOT NULL DEFAULT 0 CHECK (coverage_required IN (0, 1)),
  workshop INTEGER NOT NULL DEFAULT 1 CHECK (workshop IN (0, 1)),
  multi_object INTEGER NOT NULL DEFAULT 0 CHECK (multi_object IN (0, 1)),
  multi_part INTEGER NOT NULL DEFAULT 0 CHECK (multi_part IN (0, 1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  ${SEARCH_COLUMN_SQL}
);
${liveUniqueIndexSql("workorder_type_code_idx", "workorder_type", ["code_key"])};

CREATE TABLE workorder_work_order (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  type_id TEXT NOT NULL REFERENCES workorder_type (id),
  parent_id TEXT REFERENCES workorder_work_order (id),
  customer_account_id TEXT REFERENCES party_account (id),
  location_id TEXT REFERENCES party_contact_address (id),
  object_type TEXT,
  object_id TEXT,
  origin_type TEXT,
  origin_id TEXT,
  status TEXT NOT NULL CHECK (status IN (${STATES})),
  stage TEXT,
  currency TEXT NOT NULL CHECK (length(currency) BETWEEN 3 AND 8),
  complaint TEXT NOT NULL DEFAULT '',
  complaint_category TEXT,
  finding TEXT NOT NULL DEFAULT '',
  work_done TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  planned_start TEXT,
  planned_end TEXT,
  opened_on TEXT NOT NULL,
  completed_on TEXT,
  repeat_of_id TEXT REFERENCES workorder_work_order (id),
  return_job INTEGER NOT NULL DEFAULT 0 CHECK (return_job IN (0, 1)),
  return_confirmed_at TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((object_type IS NULL) = (object_id IS NULL)),
  CHECK ((origin_type IS NULL) = (origin_id IS NULL)),
  CHECK (return_job = 0 OR (repeat_of_id IS NOT NULL AND return_confirmed_at IS NOT NULL))
);
${liveUniqueIndexSql("workorder_work_order_code_idx", "workorder_work_order", ["code_key"])};
CREATE INDEX workorder_work_order_status_idx
  ON workorder_work_order (status, opened_on) WHERE deleted_at IS NULL;
CREATE INDEX workorder_work_order_type_idx
  ON workorder_work_order (type_id) WHERE deleted_at IS NULL;
CREATE INDEX workorder_work_order_customer_idx
  ON workorder_work_order (customer_account_id) WHERE deleted_at IS NULL;
CREATE INDEX workorder_work_order_object_idx
  ON workorder_work_order (object_type, object_id, completed_on) WHERE deleted_at IS NULL;
CREATE INDEX workorder_work_order_parent_idx
  ON workorder_work_order (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE workorder_coverage (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  coverage_type TEXT NOT NULL
    CHECK (coverage_type IN ('paid', 'insurance', 'fleet', 'warranty', 'contract', 'free_revisit')),
  payer_account_id TEXT REFERENCES party_account (id),
  cap_amount INTEGER CHECK (cap_amount IS NULL OR cap_amount >= 0),
  deductible INTEGER CHECK (deductible IS NULL OR deductible >= 0),
  currency TEXT NOT NULL CHECK (length(currency) BETWEEN 3 AND 8),
  reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  CHECK (coverage_type NOT IN ('insurance', 'fleet') OR payer_account_id IS NOT NULL),
  CHECK (coverage_type <> 'free_revisit'
    OR (payer_account_id IS NULL AND cap_amount IS NULL AND deductible IS NULL))
);
${liveUniqueIndexSql("workorder_coverage_order_idx", "workorder_coverage", ["work_order_id"])};

CREATE TABLE workorder_line (
  ${COMMON_COLUMNS_SQL},
  work_order_id TEXT NOT NULL REFERENCES workorder_work_order (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL
    CHECK (kind IN ('labour', 'part', 'service', 'surcharge', 'external_service')),
  description TEXT NOT NULL DEFAULT '',
  item_type TEXT,
  item_id TEXT,
  warehouse_id TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_code TEXT,
  unit_price INTEGER NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  discount_rate INTEGER NOT NULL DEFAULT 0 CHECK (discount_rate BETWEEN 0 AND 10000),
  vat_rate INTEGER NOT NULL DEFAULT 0 CHECK (vat_rate BETWEEN 0 AND 10000),
  unit_cost INTEGER CHECK (unit_cost IS NULL OR unit_cost >= 0),
  serial_no TEXT,
  serial_id TEXT,
  employee_id TEXT,
  coverage_included INTEGER NOT NULL DEFAULT 1 CHECK (coverage_included IN (0, 1)),
  part_class TEXT,
  approval_status TEXT NOT NULL
    CHECK (approval_status IN ('not_required', 'pending', 'approved', 'rejected', 'deferred')),
  defer_urgency TEXT CHECK (defer_urgency IS NULL OR defer_urgency IN ('urgent', 'soon', 'watch')),
  defer_until TEXT,
  deferred_outcome TEXT
    CHECK (deferred_outcome IS NULL OR deferred_outcome IN ('open', 'moved', 'abandoned')),
  moved_to_line_id TEXT REFERENCES workorder_line (id),
  note TEXT NOT NULL DEFAULT '',
  ${SEARCH_COLUMN_SQL},
  CHECK ((item_type IS NULL) = (item_id IS NULL)),
  CHECK ((approval_status = 'deferred') = (deferred_outcome IS NOT NULL)),
  CHECK ((approval_status = 'deferred') = (defer_urgency IS NOT NULL)),
  CHECK ((approval_status = 'deferred') = (defer_until IS NOT NULL)),
  CHECK (deferred_outcome IS NOT 'moved' OR moved_to_line_id IS NOT NULL)
);
CREATE INDEX workorder_line_order_idx
  ON workorder_line (work_order_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX workorder_line_deferred_idx
  ON workorder_line (deferred_outcome, defer_until) WHERE deferred_outcome IS NOT NULL;
CREATE INDEX workorder_line_item_idx
  ON workorder_line (item_id, warehouse_id) WHERE item_id IS NOT NULL;

CREATE TABLE workorder_total (
  work_order_id TEXT PRIMARY KEY REFERENCES workorder_work_order (id),
  currency TEXT NOT NULL CHECK (length(currency) BETWEEN 3 AND 8),
  line_count INTEGER NOT NULL DEFAULT 0,
  labour_net INTEGER NOT NULL DEFAULT 0,
  part_net INTEGER NOT NULL DEFAULT 0,
  service_net INTEGER NOT NULL DEFAULT 0,
  surcharge_net INTEGER NOT NULL DEFAULT 0,
  external_service_net INTEGER NOT NULL DEFAULT 0,
  net INTEGER NOT NULL DEFAULT 0,
  vat INTEGER NOT NULL DEFAULT 0,
  gross INTEGER NOT NULL DEFAULT 0,
  covered_net INTEGER NOT NULL DEFAULT 0,
  uncovered_net INTEGER NOT NULL DEFAULT 0,
  pending_count INTEGER NOT NULL DEFAULT 0,
  pending_net INTEGER NOT NULL DEFAULT 0,
  deferred_net INTEGER NOT NULL DEFAULT 0,
  rejected_net INTEGER NOT NULL DEFAULT 0
);
`;

/**
 * Step 2: a line's `deduct_stock` ("Stoktan düş"). Off, the stock never follows the line (no
 * reservation, no issue); every line from before is on, as it was.
 */
const WORK_ORDER_SCHEMA_V2_SQL = `
ALTER TABLE workorder_line
  ADD COLUMN deduct_stock INTEGER NOT NULL DEFAULT 1 CHECK (deduct_stock IN (0, 1));
`;

/**
 * Step 3: a line's `stock_cost`, the weighted average cost a carded part line with "Stoktan düş"
 * off would have left the stock at, recorded on completion; null on every line from before.
 */
const WORK_ORDER_SCHEMA_V3_SQL = `
ALTER TABLE workorder_line
  ADD COLUMN stock_cost INTEGER CHECK (stock_cost IS NULL OR stock_cost >= 0);
`;

/** The steps, in order: step `n` takes the tables from version `n - 1` to `n`. */
const STEPS: readonly string[] = [
  WORK_ORDER_SCHEMA_V1_SQL,
  WORK_ORDER_SCHEMA_V2_SQL,
  WORK_ORDER_SCHEMA_V3_SQL,
];

/** The version this package's service expects. */
const WORK_ORDER_SCHEMA_VERSION = STEPS.length;

/** Options of `migrateWorkOrderSchema`. */
type MigrateWorkOrderOptions = {
  /** The host's transaction helper; default: savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the work order tables to `WORK_ORDER_SCHEMA_VERSION` inside one transaction and
 * records it in `workorder_schema`, through `@handijitcom/data`'s module migration (ORTAK §8). Idempotent. Call it from a step of the host's chain after `migrateDataTables` and
 * `migratePartySchema` (the customer and payer are party accounts). A database newer than this
 * package throws data's `SchemaTooNewError` instead of being changed.
 */
const migrateWorkOrderSchema = (
  db: SqlConnection,
  { transaction }: MigrateWorkOrderOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: NAME,
    steps: STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/** The version of the work order tables in `db` (0 before the first migration). Reads only. */
const workOrderSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, NAME);

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`, ORTAK §8): every engine declares it from here, so its name, layer, tables
 * and steps never drift between engines. Its tables reference `party`'s (`party_account`,
 * `party_contact_address`), which migrate first (`after`).
 */
const WORK_ORDER_MODULE = Object.freeze({
  name: "workorder",
  layer: "domain",
  tables: Object.freeze(Object.values(WORK_ORDER_TABLES)),
  steps: STEPS,
  after: Object.freeze(["party"]),
} as const);

export type { MigrateWorkOrderOptions };
export {
  WORK_ORDER_MODULE,
  migrateWorkOrderSchema,
  WORK_ORDER_SCHEMA_V1_SQL,
  WORK_ORDER_SCHEMA_V2_SQL,
  WORK_ORDER_SCHEMA_V3_SQL,
  WORK_ORDER_SCHEMA_VERSION,
  workOrderSchemaVersion,
};
