import type { JsonObject } from "@handijitcom/workflow";

import type { WORK_ORDER_TRANSITIONS } from "../shared/constants";
import type { WorkOrder, WorkOrderLine, WorkOrderState } from "./model";

/** A stock movement's or reservation's source (`@handijitcom/domain-stock`'s `MovementSource`). */
type StockSource = { readonly type: string; readonly id: string };

/** What a stock reservation says (`@handijitcom/domain-stock`'s `Reservation`). */
type StockReservation = {
  variantId: string;
  warehouseId: string;
  /** `Qty4`. */
  quantity: number;
  /** Null while it holds the stock. */
  releasedAt: string | null;
};

/** A stock movement as the work order reads it back (`@handijitcom/domain-stock`'s `Movement`). */
type StockMovement = {
  variantId: string;
  warehouseId: string;
  locationId: string | null;
  lotId: string | null;
  direction: 1 | -1;
  /** `Qty4`. */
  quantity: number;
  /** `Price4`: the weighted average cost it left or came in at. */
  unitCost: number;
  /** The serial number it moved (a serial-tracked item), or null. */
  serialId: string | null;
  sourceLineId: string | null;
};

/**
 * One movement the work order posts (`@handijitcom/domain-stock`'s `MovementInput`): an `issue` or
 * a `sales_return`, with its line and the company's day. Typed as wide as the stock's own input,
 * so the stock service fits the hook.
 */
type StockMovementInput = {
  variantId: string;
  warehouseId: string;
  locationId?: string | null;
  lotId?: string | null;
  serialId?: string | null;
  direction: 1 | -1;
  /** `Qty4`. */
  quantity: number;
  kind: string;
  sourceLineId?: string | null;
  date?: string;
  note?: string;
};

/** Where an outbound quantity comes from (`@handijitcom/domain-stock`'s `Allocation`). */
type StockAllocation = {
  parts: readonly {
    locationId: string | null;
    lotId: string | null;
    /** `Qty4`. */
    quantity: number;
  }[];
  /** `Qty4` the stock cannot give. */
  missing: number;
};

/** Where a stock serial number is (`@handijitcom/domain-stock`'s `Serial`). */
type StockSerial = {
  variantId: string;
  warehouseId: string | null;
  locationId: string | null;
  lotId: string | null;
};

/**
 * The reservation hook: the face of `@handijitcom/domain-stock`'s service (`createStockService`)
 * the work order uses, structurally, so the package does not import the stock package (the part
 * reservation is a `domain-stock` reservation). The stock service itself fits; its branded ids
 * are why the members are methods.
 */
type WorkOrderStock = {
  /** What can still be reserved of a variant in a warehouse (`Qty4`). */
  available(variantId: string, warehouseId: string): number;
  /** The source's one reservation, added or moved to this quantity. */
  reserve(input: {
    source: StockSource;
    variantId: string;
    warehouseId: string;
    quantity: number;
  }): void;
  /** Lets go of what the source holds; whether it held anything. */
  release(source: StockSource): boolean;
  /** The source's reservation (released or not), or null. */
  reservation(source: StockSource): StockReservation | null;
  /** Where an outbound quantity comes from (locations, lots); what it cannot give is `missing`. */
  allocate(input: {
    variantId: string;
    warehouseId: string;
    quantity: number;
    /** The company's day: use-by lots that expired before it are never taken. */
    today?: string;
    /** What earlier lines of the same posting took, by allocation key; updated. */
    taken?: Map<string, number>;
  }): StockAllocation;
  /**
   * Posts movements for a source. The work order passes `allowNegative: true` (K-6: an issue is
   * written even when the stock is short); the stock still refuses a lot or a serial number
   * below zero and its `forbid` policy (`BLOCKED`, `details.reason` `"negative_stock"`).
   */
  post(
    source: StockSource,
    inputs: readonly StockMovementInput[],
    options?: { allowNegative?: boolean }
  ): readonly string[];
  /** Every movement of a source, in ledger order. */
  movementsOf(source: StockSource): readonly StockMovement[];
  /** Where a serial number is: its issue leaves from there. Left out, from no location or lot. */
  serials?: { get(id: string): StockSerial | null };
  /**
   * A variant's weighted average cost now (`Price4`, lira; 0 before its first movement): what an
   * issue would leave at. The work order records it on a carded part line with "Stoktan düş" off
   * when the order completes, so that line costs what it would have cost if issued. Left out,
   * such a line is costed by its own `unitCost` only.
   */
  averageCost?(variantId: string): number;
};

/** An account as the work order checks it (`@handijitcom/domain-party`'s `Account`). */
type PartyAccount = { id: string; currency: string; contactId: string };

/** A location as the work order checks it (`@handijitcom/domain-party`'s `ContactAddress`). */
type PartyAddress = { id: string; contactId: string };

/**
 * The face of `@handijitcom/domain-party`'s store (`createPartyStore`, 1.1 or later) the work
 * order uses: an account is read before a customer or payer is written, a location before it is
 * named (it must be the customer's card's). The party store itself fits.
 */
type WorkOrderParty = {
  accounts: { get(id: string): PartyAccount | null };
  addresses: { get(id: string): PartyAddress | null };
};
/** What a transition guard hook is told. */
type GuardContext = {
  workOrder: WorkOrder;
  /** The live lines of the order. */
  lines: readonly WorkOrderLine[];
};
/**
 * A requirement the host lays on transitions of the package's two flows (engine contract E1):
 * the engine's `service.visit_complete` on `complete`, `service.expert_approved` on `start`,
 * `service.open_safekeeping` on `close`, a sector's closing condition. `compileWorkOrderWorkflows`
 * adds it to the transitions' `requires`; the service registers its check with the flow. A
 * transition a sector layer adds asks for the same key through its own `requires`.
 */
type WorkOrderRequirement = {
  /** The requirement's key (`service.visit_complete`); never one of the package's own. */
  key: string;
  /** The transitions it guards; one a flow does not have (`set_out` in the workshop) is skipped. */
  transitions: readonly (typeof WORK_ORDER_TRANSITIONS)[number][];
  /** The sentence shown while it is not met, when the check gives none. */
  message?: string;
};
/** What a host requirement's check is told. */
type RequirementCheckContext = GuardContext & {
  /** The transition asked for. */
  transition: string;
  /** The user asking; null for the system. */
  actorId: string | null;
  /** The requirement's parameters as the flow wrote them (a sector layer's). */
  params: JsonObject;
};
/** A host requirement with its check: `true` when met, `false` or the sentence to show. */
type WorkOrderRequirementCheck = WorkOrderRequirement & {
  check: (context: RequirementCheckContext) => boolean | string;
};
/** The host's hooks: the engine's and the sector package's rules over the package's own. */
type WorkOrderHooks = {
  /**
   * Whether the intake form's required fields are filled (`@handijitcom/domain-dynamic-form`): `true`, or
   * the sentence that names what is empty. Asked before a completion.
   */
  requiredForm?: (context: GuardContext) => true | string;
  /**
   * The repeat-fault match keys of an order; default `category:<complaint category>` and
   * `item:<type>:<id>` for each live part line with a product card. Two orders of the same
   * object repeat when they share a key.
   */
  repeatKeys?: (context: GuardContext) => readonly string[];
  /** The warehouse of a part line that names none (the resource's van, else the main one). */
  defaultWarehouse?: (workOrder: WorkOrder) => string | null;
  /** Whether stock may not be dated on this day (`@handijitcom/access`'s period lock). */
  isPeriodLocked?: (day: string) => boolean;
};
/** What the package tells the host after a write, in the same transaction. */
type WorkOrderEvent =
  | {
      type: "workorder.work_order.transitioned";
      workOrderId: string;
      code: string;
      typeId: string;
      customerAccountId: string | null;
      objectType: string | null;
      objectId: string | null;
      from: WorkOrderState | null;
      to: WorkOrderState;
      fromStage: string | null;
      toStage: string | null;
      /** The transition's key; null for the start and a stage move. */
      transition: string | null;
      actorId: string | null;
      reason: string;
      occurredAt: string;
    }
  | {
      type: "workorder.work_order.saved";
      workOrderId: string;
      created: boolean;
    }
  | {
      type: "workorder.line.saved";
      workOrderId: string;
      lineId: string;
    };

export type {
  GuardContext,
  PartyAccount,
  PartyAddress,
  RequirementCheckContext,
  StockAllocation,
  StockMovement,
  StockMovementInput,
  StockReservation,
  StockSerial,
  StockSource,
  WorkOrderEvent,
  WorkOrderHooks,
  WorkOrderParty,
  WorkOrderRequirement,
  WorkOrderRequirementCheck,
  WorkOrderStock,
};
