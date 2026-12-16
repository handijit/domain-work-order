import { asPrice4, asQty4 } from "@handijitcom/decimal";
import type {
  StockMovement,
  StockMovementInput,
  StockReservation,
  StockSource,
  WorkOrderStock,
} from "@handijitcom/domain-work-order";

/** An in-memory reservation hook with what a test needs to set up and look at. */
type MemoryStock = WorkOrderStock & {
  /** Puts `quantity` (`Qty4`) on hand at `unitCost` (`Price4`): a receipt. */
  receive: (
    variantId: string,
    warehouseId: string,
    quantity: number,
    unitCost?: number
  ) => void;
  /** On hand of a variant in a warehouse (`Qty4`). */
  onHand: (variantId: string, warehouseId: string) => number;
  /** Every movement posted, in order, with its source. */
  movements: () => readonly (StockMovement & {
    source: StockSource;
    kind: string;
  })[];
};

const keyOf = (source: StockSource): string => `${source.type}|${source.id}`;
const placeOf = (variantId: string, warehouseId: string): string =>
  `${variantId}|${warehouseId}`;

/**
 * A stand-in for `@handijitcom/domain-stock`'s service behind the reservation hook, for an engine's
 * tests: one location, no lots, a weighted average cost per variant, stock that may go below
 * zero. Not transactional: a refused write the host undoes stays here.
 */
const createMemoryStock = (): MemoryStock => {
  const onHand = new Map<string, number>();
  const cost = new Map<string, number>();
  const reservations = new Map<string, StockReservation>();
  const ledger: (StockMovement & { source: StockSource; kind: string })[] = [];
  const reserved = (variantId: string, warehouseId: string): number =>
    [...reservations.values()]
      .filter(
        (each) =>
          each.releasedAt === null &&
          each.variantId === variantId &&
          each.warehouseId === warehouseId
      )
      .reduce((sum, each) => sum + each.quantity, 0);
  const add = (variantId: string, warehouseId: string, delta: number): void => {
    const place = placeOf(variantId, warehouseId);
    onHand.set(place, (onHand.get(place) ?? 0) + delta);
  };
  return {
    receive: (variantId, warehouseId, quantity, unitCost = 0) => {
      const before = [...onHand]
        .filter(([place]) => place.startsWith(`${variantId}|`))
        .reduce((sum, [, value]) => sum + value, 0);
      const average = cost.get(variantId) ?? 0;
      cost.set(
        variantId,
        before + quantity === 0
          ? unitCost
          : Math.round(
              (before * average + quantity * unitCost) / (before + quantity)
            )
      );
      add(variantId, warehouseId, quantity);
    },
    onHand: (variantId, warehouseId) =>
      onHand.get(placeOf(variantId, warehouseId)) ?? 0,
    movements: () => ledger,
    available: (variantId, warehouseId) =>
      asQty4(
        (onHand.get(placeOf(variantId, warehouseId)) ?? 0) -
          reserved(variantId, warehouseId)
      ),
    reserve: ({ source, variantId, warehouseId, quantity }) => {
      reservations.set(keyOf(source), {
        variantId,
        warehouseId,
        quantity,
        releasedAt: null,
      });
    },
    release: (source) => {
      const held = reservations.get(keyOf(source));
      if (held === undefined || held.releasedAt !== null) return false;
      reservations.set(keyOf(source), { ...held, releasedAt: "released" });
      return true;
    },
    reservation: (source) => reservations.get(keyOf(source)) ?? null,
    averageCost: (variantId) => asPrice4(cost.get(variantId) ?? 0),
    allocate: ({ quantity }) => ({
      parts: [{ locationId: null, lotId: null, quantity }],
      missing: asQty4(0),
    }),
    post: (source, inputs: readonly StockMovementInput[]) =>
      inputs.map((input, index) => {
        add(
          input.variantId,
          input.warehouseId,
          input.direction * input.quantity
        );
        ledger.push({
          variantId: input.variantId,
          warehouseId: input.warehouseId,
          locationId: input.locationId ?? null,
          lotId: input.lotId ?? null,
          serialId: input.serialId ?? null,
          direction: input.direction,
          quantity: input.quantity,
          unitCost: asPrice4(cost.get(input.variantId) ?? 0),
          sourceLineId: input.sourceLineId ?? null,
          source,
          kind: input.kind,
        });
        return `${keyOf(source)}#${ledger.length}#${index}`;
      }),
    movementsOf: (source) =>
      ledger.filter(
        (movement) =>
          movement.source.type === source.type &&
          movement.source.id === source.id
      ),
  };
};

export type { MemoryStock };
export { createMemoryStock };
