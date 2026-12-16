import { isServiceError } from "@handijitcom/data";
import { asPrice4, asQty4, lineAmount } from "@handijitcom/decimal";
import {
  isCounted,
  isLocked,
  isReserving,
  LINE_TYPE,
  WORK_ORDER_TYPE,
  workOrderError,
} from "@handijitcom/domain-work-order";
import type {
  IssuedPart,
  LineStock,
  StockMovementInput,
  StockReservation,
  StockSource,
  WorkOrder,
  WorkOrderHooks,
  WorkOrderLine,
  WorkOrderStock,
  WorkOrderTexts,
} from "@handijitcom/domain-work-order";

/** What one line holds of one variant in one warehouse after its issues and returns. */
type IssueEntry = {
  variantId: string;
  warehouseId: string;
  /** `Qty4`, net of returns. */
  net: number;
  /** Lira kuruş, net of returns. */
  cost: number;
  /** Net per location and lot, latest first when read back, for returns to where it left. */
  groups: Map<
    string,
    {
      locationId: string | null;
      lotId: string | null;
      serialId: string | null;
      net: number;
    }
  >;
};

/** A line's entries by `variant|warehouse`. */
type LineIssues = Map<string, IssueEntry>;

/** A line as the stock rules read it, with whether it is still live. */
type StockLine = WorkOrderLine & { deleted: boolean };

/** The part reservation rules (the engine's R1–R6) over the reservation hook. */
type StockRules = {
  /** Every line's issues of an order, from the stock's movements. */
  issuesOf: (workOrderId: string) => Map<string, LineIssues>;
  /** Makes a line's reservation what the rule asks for now. */
  syncLine: (line: StockLine, workOrder: WorkOrder, issues: LineIssues) => void;
  /** Issues the counted lines (`complete`) or returns everything (`cancel`); releases all. */
  settle: (
    workOrder: WorkOrder,
    lines: readonly StockLine[],
    mode: "complete" | "cancel"
  ) => void;
  /** Moves an open reservation from one line to another (`moveLine`); whether it did. */
  transfer: (from: StockLine, to: StockLine) => boolean;
  /** A part line's stock, or null for a line the stock does not follow. */
  lineStock: (
    line: StockLine,
    workOrder: WorkOrder,
    issues: LineIssues
  ) => LineStock | null;
  /** What left the stock for an order's lines, at what cost. */
  issuedParts: (workOrderId: string) => IssuedPart[];
};

const keyOf = (variantId: string, warehouseId: string): string =>
  `${variantId}|${warehouseId}`;

const lineSource = (id: string): StockSource => ({ type: LINE_TYPE, id });

const orderSource = (id: string): StockSource => ({
  type: WORK_ORDER_TYPE,
  id,
});

/**
 * Whether the stock follows a line: a part with a product card and a warehouse whose
 * "Stoktan düş" is on.
 */
const isStocked = (
  line: Pick<WorkOrderLine, "kind" | "itemId" | "warehouseId" | "deductStock">
): line is WorkOrderLine & { itemId: string; warehouseId: string } =>
  line.kind === "part" &&
  line.itemId !== null &&
  line.warehouseId !== null &&
  line.deductStock;

/**
 * Whether a line costs what its part would have left the stock at without being issued: a
 * carded part with "Stoktan düş" off (`stockCost`, recorded on completion).
 */
const isStockCosted = (
  line: Pick<WorkOrderLine, "kind" | "itemId" | "deductStock">
): line is WorkOrderLine & { itemId: string } =>
  line.kind === "part" && line.itemId !== null && !line.deductStock;

/** What a line's entry for its current product card and warehouse says is issued. */
const currentIssued = (
  line: WorkOrderLine & { itemId: string; warehouseId: string },
  issues: LineIssues
): number => issues.get(keyOf(line.itemId, line.warehouseId))?.net ?? 0;

/** The reservation a source holds now, or null. */
const openOf = (held: StockReservation | null): StockReservation | null =>
  held !== null && held.releasedAt === null && held.quantity > 0 ? held : null;

const createStockRules = (
  stock: WorkOrderStock,
  hooks: WorkOrderHooks,
  texts: WorkOrderTexts,
  today: () => string
): StockRules => {
  const issuesOf = (workOrderId: string): Map<string, LineIssues> => {
    const byLine = new Map<string, LineIssues>();
    for (const movement of stock.movementsOf(orderSource(workOrderId))) {
      if (movement.sourceLineId === null) continue;
      let issues = byLine.get(movement.sourceLineId);
      if (issues === undefined) {
        issues = new Map();
        byLine.set(movement.sourceLineId, issues);
      }
      const key = keyOf(movement.variantId, movement.warehouseId);
      let entry = issues.get(key);
      if (entry === undefined) {
        entry = {
          variantId: movement.variantId,
          warehouseId: movement.warehouseId,
          net: 0,
          cost: 0,
          groups: new Map(),
        };
        issues.set(key, entry);
      }
      const out = -movement.direction;
      entry.net += out * movement.quantity;
      entry.cost +=
        out *
        lineAmount(asQty4(movement.quantity), asPrice4(movement.unitCost));
      const groupKey = `${movement.locationId ?? ""}|${movement.lotId ?? ""}|${movement.serialId ?? ""}`;
      const group = entry.groups.get(groupKey) ?? {
        locationId: movement.locationId,
        lotId: movement.lotId,
        serialId: movement.serialId,
        net: 0,
      };
      group.net += out * movement.quantity;
      entry.groups.delete(groupKey);
      entry.groups.set(groupKey, group);
    }
    return byLine;
  };

  /** What the rule asks a line to hold now. */
  const wanted = (
    line: StockLine,
    workOrder: WorkOrder,
    issues: LineIssues
  ): number =>
    isStocked(line) &&
    !line.deleted &&
    !isLocked(workOrder.status) &&
    isReserving(line.approvalStatus)
      ? Math.max(0, line.quantity - currentIssued(line, issues))
      : 0;

  const syncLine = (
    line: StockLine,
    workOrder: WorkOrder,
    issues: LineIssues
  ): void => {
    const source = lineSource(line.id);
    const open = openOf(stock.reservation(source));
    const want = wanted(line, workOrder, issues);
    if (want === 0 || !isStocked(line)) {
      if (open !== null) stock.release(source);
      return;
    }
    const sameKey =
      open !== null &&
      open.variantId === line.itemId &&
      open.warehouseId === line.warehouseId;
    if (sameKey && open.quantity === want) return;
    const available =
      stock.available(line.itemId, line.warehouseId) +
      (sameKey ? open.quantity : 0);
    // All or nothing (R2): a line the stock cannot cover holds nothing and waits
    // for the goods ("Sipariş edilecek"); `retryReservations` tries it again.
    if (available >= want)
      stock.reserve({
        source,
        variantId: line.itemId,
        warehouseId: line.warehouseId,
        quantity: asQty4(want),
      });
    else if (open !== null) stock.release(source);
  };

  /**
   * Posts one line's movements; the stock's refusal of a serial-tracked part without its serial
   * and of a lot-tracked part short of its lots becomes the work order's own: `INVALID` on
   * `serialId` (`serial_required`) and `BLOCKED` (`negative_stock`).
   */
  const postLine = (
    workOrder: WorkOrder,
    line: StockLine,
    inputs: readonly StockMovementInput[]
  ): void => {
    try {
      // K-6: the issue is written even when the stock is short; ordinary stock goes below zero
      // (the stock's negative report shows it), the stock refuses a lot or a serial number.
      stock.post(orderSource(workOrder.id), inputs, { allowNegative: true });
    } catch (error) {
      const field =
        isServiceError(error) && error.code === "INVALID"
          ? error.fields[0]?.field
          : undefined;
      if (field === "serialId" && line.serialId === null)
        throw workOrderError("serial_required", texts.fields.serialRequired, {
          fields: [{ field: "serialId", message: texts.fields.serialRequired }],
          details: { lineId: line.id },
        });
      if (field === "lotId")
        throw workOrderError("negative_stock", texts.refusals.trackedShort, {
          details: { lineId: line.id },
        });
      throw error;
    }
  };

  const settle = (
    workOrder: WorkOrder,
    lines: readonly StockLine[],
    mode: "complete" | "cancel"
  ): void => {
    const day = today();
    const issued = issuesOf(workOrder.id);
    const postings: { line: StockLine; inputs: StockMovementInput[] }[] = [];
    const taken = new Map<string, number>();
    for (const line of lines) {
      stock.release(lineSource(line.id));
      const inputs: StockMovementInput[] = [];
      const target =
        mode === "complete" &&
        !line.deleted &&
        isStocked(line) &&
        isCounted(line.approvalStatus)
          ? line.quantity
          : 0;
      const issues = issued.get(line.id) ?? new Map<string, IssueEntry>();
      const current = isStocked(line)
        ? keyOf(line.itemId, line.warehouseId)
        : null;
      // What left under another serial number than the line's comes back whole; of what left
      // under its own (none on a line without one), what is above the target.
      let kept = 0;
      for (const [key, entry] of issues) {
        const held = [...entry.groups.values()].filter(
          (group) => group.net > 0
        );
        const own = held.filter((group) => group.serialId === line.serialId);
        const ownNet = own.reduce((sum, group) => sum + group.net, 0);
        const keep = key === current ? Math.min(ownNet, target) : 0;
        if (key === current) kept = keep;
        let back = ownNet - keep;
        // Returns go back where the part left, the latest location and lot first.
        const returning = [
          ...held.filter((group) => group.serialId !== line.serialId),
          ...own.reverse().map((group) => ({ ...group, limit: true })),
        ];
        for (const group of returning) {
          const limited = "limit" in group;
          if (limited && back <= 0) break;
          const quantity = limited ? Math.min(back, group.net) : group.net;
          inputs.push({
            variantId: entry.variantId,
            warehouseId: entry.warehouseId,
            locationId: group.locationId,
            lotId: group.lotId,
            serialId: group.serialId,
            direction: 1,
            quantity: asQty4(quantity),
            kind: "sales_return",
            sourceLineId: line.id,
            date: day,
          });
          if (limited) back -= quantity;
        }
      }
      const more = target - kept;
      if (more > 0 && isStocked(line)) {
        const serial =
          line.serialId === null
            ? undefined
            : (stock.serials?.get(line.serialId) ?? null);
        const allocation =
          serial === undefined
            ? stock.allocate({
                variantId: line.itemId,
                warehouseId: line.warehouseId,
                quantity: asQty4(more),
                today: day,
                taken,
              })
            : {
                // A serial number leaves from where it is.
                parts: [
                  {
                    locationId: serial?.locationId ?? null,
                    lotId: serial?.lotId ?? null,
                    quantity: asQty4(more),
                  },
                ],
                missing: 0,
              };
        const parts = [
          ...allocation.parts.filter((part) => part.quantity > 0),
          ...(allocation.missing > 0
            ? [{ locationId: null, lotId: null, quantity: allocation.missing }]
            : []),
        ];
        for (const part of parts)
          inputs.push({
            variantId: line.itemId,
            warehouseId: line.warehouseId,
            locationId: part.locationId,
            lotId: part.lotId,
            serialId: line.serialId,
            direction: -1,
            quantity: part.quantity,
            kind: "issue",
            sourceLineId: line.id,
            date: day,
          });
      }
      if (inputs.length > 0) postings.push({ line, inputs });
    }
    if (postings.length === 0) return;
    if (hooks.isPeriodLocked?.(day) === true)
      throw workOrderError("periodLocked", texts.refusals.periodLocked(day), {
        details: { day },
      });
    for (const { line, inputs } of postings) postLine(workOrder, line, inputs);
  };

  const transfer = (from: StockLine, to: StockLine): boolean => {
    const open = openOf(stock.reservation(lineSource(from.id)));
    if (open === null) return false;
    // The moved line takes over what the old one held: the source changes and no second
    // reservation opens (R5). A movable line has issued nothing, so it held its
    // whole quantity, which the copy carries over.
    stock.release(lineSource(from.id));
    stock.reserve({
      source: lineSource(to.id),
      variantId: open.variantId,
      warehouseId: open.warehouseId,
      quantity: open.quantity,
    });
    return true;
  };

  const lineStock = (
    line: StockLine,
    workOrder: WorkOrder,
    issues: LineIssues
  ): LineStock | null => {
    if (!isStocked(line) && issues.size === 0) return null;
    const open = openOf(stock.reservation(lineSource(line.id)));
    const reserved = open?.quantity ?? 0;
    let issued = 0;
    for (const entry of issues.values()) issued += entry.net;
    return {
      reserved,
      issued,
      toOrder: reserved === 0 && wanted(line, workOrder, issues) > 0,
    };
  };

  const issuedParts = (workOrderId: string): IssuedPart[] =>
    [...issuesOf(workOrderId)].flatMap(([lineId, issues]) =>
      [...issues.values()]
        .filter((entry) => entry.net !== 0 || entry.cost !== 0)
        .map((entry) => ({
          lineId,
          itemId: entry.variantId,
          warehouseId: entry.warehouseId,
          quantity: entry.net,
          cost: entry.cost,
        }))
    );

  return { issuesOf, syncLine, settle, transfer, lineStock, issuedParts };
};

export type { LineIssues, StockLine, StockRules };
export { createStockRules, isStockCosted, isStocked };
