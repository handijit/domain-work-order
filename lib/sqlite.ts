// The work order service over a program's node:sqlite file: the table declarations, the
// migration and the service. The list below IS the entry's public contract; this file holds no
// logic.
export {
  WORK_ORDER_MODULE,
  migrateWorkOrderSchema,
  WORK_ORDER_SCHEMA_V1_SQL,
  WORK_ORDER_SCHEMA_VERSION,
  workOrderSchemaVersion,
} from "./sqlite/schema";
export type { MigrateWorkOrderOptions } from "./sqlite/schema";
export { createWorkOrderService } from "./sqlite/service";
export type {
  WorkOrderService,
  WorkOrderServiceOptions,
  WorkOrderWorkflowParts,
} from "./sqlite/service";
export type { SubjectMove, SubjectMover } from "./sqlite/subject-move";
export { WORK_ORDER_TABLES } from "./sqlite/tables";
