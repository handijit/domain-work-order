import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "workorder_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2, §3):
// the class of each, its columns with their types and scales, and the engine specification's
// names (the service engine's record table). The store, the sync, the export archive and the
// contract gate read these declarations; `WORK_ORDER_SCHEMA_V1_SQL` makes the same tables. The
// status history is `@handijitcom/workflow`'s ledger, not a table of this package.

const type = defineTable({
  name: "workorder_type",
  prefix: PREFIX,
  class: "main",
  columns: {
    code: { type: "text", specName: "kod" },
    code_key: { type: "text", businessKey: "code" },
    name: { type: "text", specName: "ad" },
    stage_set: { type: "text", nullable: true, specName: "asama_seti_id" },
    form_template_ref: {
      type: "text",
      nullable: true,
      specName: "form_sablon_id",
    },
    default_duration_min: {
      type: "integer",
      nullable: true,
      specName: "varsayilan_sure_dk",
    },
    coverage_required: { type: "boolean", specName: "kapsam_tipi_zorunlu" },
    workshop: { type: "boolean", specName: "atolye" },
    multi_object: { type: "boolean", specName: "cok_nesneli" },
    multi_part: { type: "boolean", specName: "cok_parcali" },
    active: { type: "boolean", specName: "durum" },
  },
  search: ["code", "name"],
  description:
    "A work order type (`is_emri_turu`): its flow (workshop or field), the stage set and intake form template its orders follow; code unique among live rows.",
});

const workOrder = defineTable({
  name: "workorder_work_order",
  prefix: PREFIX,
  class: "main",
  columns: {
    code: { type: "text", specName: "no" },
    code_key: { type: "text", businessKey: "code" },
    type_id: { type: "id", references: "workorder_type", specName: "tur_id" },
    parent_id: {
      type: "id",
      nullable: true,
      references: "workorder_work_order",
      specName: "ust_is_emri_id",
    },
    customer_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "hesap_id",
    },
    location_id: {
      type: "id",
      nullable: true,
      references: "party_contact_address",
      specName: "lokasyon_id",
    },
    object_type: { type: "text", nullable: true, specName: "nesne_turu" },
    object_id: { type: "text", nullable: true, specName: "nesne_id" },
    origin_type: { type: "text", nullable: true, specName: "talep_turu" },
    origin_id: { type: "text", nullable: true, specName: "talep_id" },
    status: { type: "text", specName: "durum" },
    stage: { type: "text", nullable: true, specName: "asama_id" },
    currency: { type: "text", specName: "para_birimi" },
    complaint: { type: "text", specName: "sikayet" },
    complaint_category: {
      type: "text",
      nullable: true,
      specName: "sikayet_kategorisi",
    },
    finding: { type: "text", specName: "tespit" },
    work_done: { type: "text", specName: "yapilan_islem" },
    note: { type: "text", specName: "not" },
    planned_start: {
      type: "wall-time",
      nullable: true,
      specName: "plan_baslangic",
    },
    planned_end: { type: "wall-time", nullable: true, specName: "plan_bitis" },
    opened_on: { type: "date", specName: "zd_acildi" },
    completed_on: { type: "date", nullable: true, specName: "zd_bitti" },
    repeat_of_id: {
      type: "id",
      nullable: true,
      references: "workorder_work_order",
      specName: "tekrar_is_emri_id",
    },
    return_job: { type: "boolean", specName: "geri_donus" },
    return_confirmed_at: {
      type: "instant",
      nullable: true,
      specName: "geri_donus_onay_zamani",
    },
  },
  search: ["code", "complaint", "finding"],
  description:
    "A work order (`is_emri`): its type, customer, object, flow state and stage, complaint and finding, plan, repeat link and return-job flag. Its total is derived (`workorder_total`) and its status history is `workflow_transition`.",
});

const coverage = defineTable({
  name: "workorder_coverage",
  prefix: PREFIX,
  class: "main",
  columns: {
    work_order_id: {
      type: "id",
      references: "workorder_work_order",
      specName: "is_emri_id",
    },
    coverage_type: { type: "text", specName: "kapsam_tipi" },
    payer_account_id: {
      type: "id",
      nullable: true,
      references: "party_account",
      specName: "odeyen_hesap_id",
    },
    cap_amount: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "tavan_tutar",
    },
    deductible: {
      type: "integer",
      nullable: true,
      scale: "kurus",
      specName: "muafiyet",
    },
    currency: { type: "text", specName: "para_birimi" },
    reference: { type: "text", specName: "dosya_no" },
    note: { type: "text", specName: "not" },
  },
  description:
    "Who pays a work order and up to how much (K-1): paid, insurance, fleet, warranty, contract or free revisit (no payer, cap or deductible), the payer account, the cap and the deductible net of VAT; one per order among live rows.",
});

const line = defineTable({
  name: "workorder_line",
  prefix: PREFIX,
  class: "main",
  columns: {
    work_order_id: {
      type: "id",
      references: "workorder_work_order",
      specName: "is_emri_id",
    },
    sort_order: { type: "integer", specName: "sira" },
    kind: { type: "text", specName: "tur" },
    description: { type: "text", specName: "aciklama" },
    item_type: { type: "text", nullable: true, specName: "stok_turu" },
    item_id: { type: "text", nullable: true, specName: "stok_id" },
    warehouse_id: { type: "text", nullable: true, specName: "depo_id" },
    quantity: { type: "integer", scale: "qty4", specName: "miktar" },
    unit_code: { type: "text", nullable: true, specName: "birim" },
    unit_price: { type: "integer", scale: "price4", specName: "birim_fiyat" },
    discount_rate: { type: "integer", scale: "pct2", specName: "iskonto" },
    vat_rate: { type: "integer", scale: "pct2", specName: "kdv_orani" },
    unit_cost: {
      type: "integer",
      nullable: true,
      scale: "price4",
      specName: "birim_maliyet",
    },
    stock_cost: {
      type: "integer",
      nullable: true,
      scale: "price4",
      specName: "stok_maliyeti",
    },
    serial_no: { type: "text", nullable: true, specName: "seri_no" },
    serial_id: { type: "text", nullable: true, specName: "stok_seri_id" },
    employee_id: {
      type: "text",
      nullable: true,
      specName: "yapan_personel_id",
    },
    coverage_included: { type: "boolean", specName: "kapsam" },
    deduct_stock: { type: "boolean", specName: "stoktan_dus" },
    part_class: { type: "text", nullable: true, specName: "parca_sinifi" },
    approval_status: { type: "text", specName: "onay_durumu" },
    defer_urgency: {
      type: "text",
      nullable: true,
      specName: "erteleme_aciliyet",
    },
    defer_until: { type: "date", nullable: true, specName: "erteleme_tarihi" },
    deferred_outcome: {
      type: "text",
      nullable: true,
      specName: "erteleme_sonucu",
    },
    moved_to_line_id: {
      type: "id",
      nullable: true,
      references: "workorder_line",
      specName: "tasinan_kalem_id",
    },
    note: { type: "text", specName: "not" },
  },
  search: ["description"],
  description:
    "A line of a work order (`is_emri_kalem`): labour, part, service, surcharge or external service, its product card and warehouse, quantity, net price, discount and VAT rate, unit cost (lines the stock does not follow), stock cost (a carded part the stock does not follow, at completion), serial number, performer, coverage flag, approval status and deferral. Its amount is derived; a part's reservation and issue are `@handijitcom/domain-stock`'s, sourced `workorder.line` and `workorder.work_order`.",
});

const total = defineTable({
  name: "workorder_total",
  prefix: PREFIX,
  class: "derived",
  key: ["work_order_id"],
  columns: {
    work_order_id: {
      type: "id",
      references: "workorder_work_order",
      specName: "is_emri_id",
    },
    currency: { type: "text", specName: "para_birimi" },
    line_count: { type: "integer" },
    labour_net: { type: "integer", scale: "kurus" },
    part_net: { type: "integer", scale: "kurus" },
    service_net: { type: "integer", scale: "kurus" },
    surcharge_net: { type: "integer", scale: "kurus" },
    external_service_net: { type: "integer", scale: "kurus" },
    net: { type: "integer", scale: "kurus", specName: "tutar_toplam" },
    vat: { type: "integer", scale: "kurus" },
    gross: { type: "integer", scale: "kurus" },
    covered_net: { type: "integer", scale: "kurus" },
    uncovered_net: { type: "integer", scale: "kurus" },
    pending_count: { type: "integer" },
    pending_net: { type: "integer", scale: "kurus" },
    deferred_net: { type: "integer", scale: "kurus" },
    rejected_net: { type: "integer", scale: "kurus" },
  },
  description:
    "A work order's total from its live lines (`tutar_toplam`): only `not_required` and `approved` lines count; never synced, rebuilt from the lines (`rebuildTotals`).",
});

/** The module's tables, in sync order (a row's references travel before it). */
const WORK_ORDER_TABLES = Object.freeze({
  type,
  workOrder,
  coverage,
  line,
  total,
  /** `workorder_schema`, the version `migrateWorkOrderSchema` records (auxiliary). */
  schema: schemaTable(PREFIX),
});

export { WORK_ORDER_TABLES };
