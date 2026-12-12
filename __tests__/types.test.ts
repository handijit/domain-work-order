import type { createPartyStore } from "@handijitcom/domain-party/sqlite";
import type { StockService } from "@handijitcom/domain-stock/sqlite";
import { describe, expectTypeOf, test } from "vitest";

import type { WorkOrderParty, WorkOrderStock } from "../lib/index";

// The ports are structural: the real services fit them without an adapter (checked by tsc).
describe("the ports", () => {
  test("the ledger is a reservation hook and the party store a party face", () => {
    expectTypeOf<StockService>().toMatchTypeOf<WorkOrderStock>();
    expectTypeOf<
      ReturnType<typeof createPartyStore>
    >().toMatchTypeOf<WorkOrderParty>();
  });
});
