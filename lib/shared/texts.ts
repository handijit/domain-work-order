import type {
  ApprovalStatus,
  CoverageType,
  DeferredOutcome,
  DeferUrgency,
  LineKind,
  WorkOrderState,
} from "../types/model";
import type { WORK_ORDER_TRANSITIONS } from "./constants";
import type { WorkOrderErrorCode } from "./errors";

type TransitionKey = (typeof WORK_ORDER_TRANSITIONS)[number];

/** Every user-facing text of the package, in Turkish; a program overrides any of them. */
type WorkOrderTexts = {
  errors: Record<WorkOrderErrorCode, string>;
  /** The sentences next to an input that must be corrected. */
  fields: {
    required: string;
    text: (max: number) => string;
    code: string;
    codeTaken: (code: string) => string;
    id: string;
    polymorphicType: string;
    pair: string;
    wholeFrom: (min: number) => string;
    positive: string;
    rate: string;
    day: string;
    wallTime: string;
    plannedOrder: string;
    currency: string;
    choice: (allowed: readonly string[]) => string;
    boolean: string;
    typeMissing: string;
    typeInactive: string;
    typeFlow: string;
    accountMissing: string;
    payerRequired: string;
    coverageRequired: string;
    coverageCurrency: string;
    parentMissing: string;
    parentCycle: string;
    itemRequired: string;
    warehouseRequired: string;
    deferRequired: string;
    deferOnly: string;
    approvalViaSet: string;
    notDeferred: string;
    moved: string;
    movedLine: string;
    moveTarget: string;
    moveCurrency: string;
    moveIssued: string;
    repeatSelf: string;
    repeatObject: string;
    repeatMissing: string;
    returnWithoutRepeat: string;
    currencyInUse: string;
    costStocked: string;
    freeRevisitPayer: string;
    freeRevisitParent: string;
    freeRevisitPrice: string;
    freeRevisitSource: string;
    serialRequired: string;
    serialStocked: string;
    serialOther: string;
    serialQuantity: string;
    locationMissing: string;
    locationForeign: string;
  };
  /** Why a work order or one of its parts cannot change. */
  refusals: {
    locked: (state: string) => string;
    typeInUse: (count: number) => string;
    typeFlowInUse: (count: number) => string;
    removeState: (state: string) => string;
    pendingApprovals: (count: number) => string;
    formIncomplete: string;
    periodLocked: (day: string) => string;
    trackedShort: string;
  };
  states: Record<WorkOrderState, string>;
  transitions: Record<TransitionKey, string>;
  flows: { field: string; workshop: string };
  fieldNames: { complaint: string; finding: string; workDone: string };
  kinds: Record<LineKind, string>;
  approvals: Record<ApprovalStatus, string>;
  urgencies: Record<DeferUrgency, string>;
  outcomes: Record<DeferredOutcome, string>;
  coverage: Record<CoverageType, string>;
  permissions: { group: string; reopen: string };
};

/** What a program may override: any text of any group. */
type WorkOrderTextOverrides = {
  [Group in keyof WorkOrderTexts]?: Partial<WorkOrderTexts[Group]>;
};

const WORK_ORDER_TEXTS: WorkOrderTexts = {
  errors: {
    INVALID: "Bazı alanlar düzeltilmeli.",
    NOT_FOUND: "Kayıt bulunamadı; silinmiş olabilir.",
    WRONG_STATUS: "İş emri bu durumda değiştirilemez.",
    BLOCKED: "Bu adım şu an atılamaz.",
    PERIOD_LOCKED: "Dönem kilitli; bu güne stok hareketi yazılamaz.",
  },
  fields: {
    required: "Bu alan zorunludur.",
    text: (max) => `En çok ${max} karakter olabilir.`,
    code: "Kod boş olamaz; en çok 32 karakter olabilir.",
    codeTaken: (code) => `“${code}” kodu başka bir kayıtta kullanılıyor.`,
    id: "Geçerli bir kayıt seçin.",
    polymorphicType:
      "Kayıt türü “paket.varlık” biçiminde olmalı (örneğin asset.object).",
    pair: "Kayıt türü ve kimliği birlikte verilmeli.",
    wholeFrom: (min) => `${min} ya da daha büyük bir tam sayı olmalı.`,
    positive: "Sıfırdan büyük olmalı.",
    rate: "%0 ile %100 arasında olmalı.",
    day: "Geçerli bir tarih girin (YYYY-AA-GG).",
    wallTime: "Geçerli bir tarih ve saat girin (YYYY-AA-GGTSS:DD).",
    plannedOrder: "Plan bitişi başlangıçtan önce olamaz.",
    currency: "Geçerli bir para birimi seçin.",
    choice: (allowed) => `Şunlardan biri olmalı: ${allowed.join(", ")}.`,
    boolean: "Evet ya da hayır olmalı.",
    typeMissing: "İş emri türü bulunamadı.",
    typeInactive: "Bu iş emri türü pasif; yeni iş emrinde kullanılamaz.",
    typeFlow:
      "İş emri türü yalnız aynı işleyişteki bir türle değişir: atölye işi atölye, saha işi saha türüyle.",
    accountMissing: "Cari hesap bulunamadı.",
    payerRequired: "Bu kapsam tipinde ödeyen hesap zorunludur.",
    coverageRequired: "Bu iş emri türünde kapsam bilgisi zorunludur.",
    coverageCurrency: "Kapsamın para birimi iş emrininkiyle aynı olmalı.",
    parentMissing: "Üst iş emri bulunamadı.",
    parentCycle: "Bir iş emri kendisinin ya da alt iş emrinin altına konamaz.",
    itemRequired: "Stoklu parça kaleminde ürün seçilmeli.",
    warehouseRequired: "Stoklu parça kaleminde depo seçilmeli.",
    deferRequired:
      "Ertelenen kalemde aciliyet ve hatırlatma tarihi zorunludur.",
    deferOnly: "Aciliyet ve hatırlatma tarihi yalnız ertelenen kalemde olur.",
    approvalViaSet: "Onay durumu kalem onayıyla değişir.",
    notDeferred: "Kalem ertelenmiş değil.",
    moved: "Kalem başka bir iş emrine taşınmış; değiştirilemez.",
    movedLine:
      "Yalnız açık ertelenen ya da reddedilmemiş, stoktan düşülmemiş kalem taşınır.",
    moveTarget: "Kalem aynı iş emrine taşınamaz.",
    moveCurrency: "Kalem para birimi farklı bir iş emrine taşınamaz.",
    moveIssued: "Stoktan düşülmüş kalem taşınamaz.",
    repeatSelf: "İş emri kendisinin tekrarı olamaz.",
    repeatObject: "Tekrar bağı yalnız aynı nesnenin önceki iş emrine kurulur.",
    repeatMissing: "Önceki iş emri bulunamadı.",
    returnWithoutRepeat:
      "Geri dönüş işi için önce tekrarlanan iş emri bağlanmalı.",
    currencyInUse: "Kalemi olan iş emrinin para birimi değiştirilemez.",
    costStocked:
      "Stoklu parçanın maliyeti stok çıkışından gelir; birim maliyet girilmez.",
    freeRevisitPayer:
      "Ücretsiz tekrar ziyarette ödeyen, tavan ve muafiyet olmaz.",
    freeRevisitParent:
      "Ücretsiz tekrar ziyaret bir üst iş emrine bağlı olmalı.",
    freeRevisitPrice: "Ücretsiz tekrar ziyarette kalemlerin fiyatı 0 olmalı.",
    freeRevisitSource: "İptal edilmiş iş emrinden tekrar ziyaret açılamaz.",
    serialRequired:
      "Seri izlenen parçada stoktaki seri numarası seçilmeli; seçmeden iş emri tamamlanamaz.",
    serialStocked:
      "Stoktaki seri numarası yalnız stoklu parça kalemine bağlanır.",
    serialOther: "Bu seri numarası stokta bu parçanın değil.",
    serialQuantity:
      "Seri numaralı parça tek adettir; miktar 1 olmalı. İki adet için iki kalem açın.",
    locationMissing: "Adres bulunamadı.",
    locationForeign: "Adres, iş emrinin cari hesabının kartına ait değil.",
  },
  refusals: {
    locked: (state) =>
      `İş emri ${state} durumunda ve kilitli. Değiştirmek için yönetici gerekçeyle yeniden açmalı.`,
    typeInUse: (count) =>
      `Bu türde ${count} iş emri var; tür silinemez, pasife alınabilir.`,
    typeFlowInUse: (count) =>
      `Bu türde açık ${count} iş emri var; atölye işareti ve aşama seti şimdi değiştirilemez.`,
    removeState: (state) =>
      `${state} durumundaki iş emri silinemez; yalnız açık ya da iptal edilmiş iş emri silinir.`,
    pendingApprovals: (count) =>
      `Onay bekleyen ${count} kalem var: önce onaylatın, reddedin ya da erteleyin.`,
    formIncomplete: "Kabul formunun zorunlu alanları boş.",
    periodLocked: (day) =>
      `${day} günü kilitli bir dönemde; stok hareketi yazılamaz.`,
    trackedShort:
      "Lot izlenen parçanın stoğu yetmiyor; lotlu stok eksiye düşmez. Önce mal kabulünü girin.",
  },
  states: {
    open: "Açık",
    planned: "Planlandı",
    en_route: "Yolda",
    in_progress: "İşlemde",
    awaiting_approval: "Onay bekliyor",
    awaiting_parts: "Parça bekliyor",
    at_external_service: "Dış serviste",
    completed: "Tamamlandı",
    delivered: "Teslim edildi",
    closed: "Kapandı",
    cancelled: "İptal",
  },
  transitions: {
    plan: "Planla",
    set_out: "Yola çık",
    start: "İşe başla",
    await_approval: "Onaya gönder",
    await_parts: "Parça bekle",
    send_external: "Dış servise gönder",
    resume: "İşleme dön",
    complete: "Tamamla",
    deliver: "Teslim et",
    close: "Kapat",
    reopen: "Yeniden aç",
    cancel: "İptal et",
  },
  flows: { field: "İş emri (saha)", workshop: "İş emri (atölye)" },
  fieldNames: {
    complaint: "Şikâyet",
    finding: "Tespit",
    workDone: "Yapılan işlem",
  },
  kinds: {
    labour: "İşçilik",
    part: "Parça",
    service: "Hizmet",
    surcharge: "Ek ücret",
    external_service: "Dış servis",
  },
  approvals: {
    not_required: "Onay gerekmez",
    pending: "Onay bekliyor",
    approved: "Onaylandı",
    rejected: "Reddedildi",
    deferred: "Ertelendi",
  },
  urgencies: { urgent: "Acil", soon: "Yakında", watch: "İzlenecek" },
  outcomes: { open: "Açık", moved: "Taşındı", abandoned: "Vazgeçildi" },
  coverage: {
    paid: "Ücretli",
    insurance: "Sigorta",
    fleet: "Filo",
    warranty: "Garanti",
    contract: "Sözleşme",
    free_revisit: "Ücretsiz tekrar ziyaret",
  },
  permissions: {
    group: "İş emri",
    reopen: "Kapanmış iş emrini gerekçeyle yeniden açma",
  },
};

/** The package's texts with a program's words laid over them. */
const withWorkOrderTexts = (
  overrides: WorkOrderTextOverrides = {}
): WorkOrderTexts => ({
  errors: { ...WORK_ORDER_TEXTS.errors, ...overrides.errors },
  fields: { ...WORK_ORDER_TEXTS.fields, ...overrides.fields },
  refusals: { ...WORK_ORDER_TEXTS.refusals, ...overrides.refusals },
  states: { ...WORK_ORDER_TEXTS.states, ...overrides.states },
  transitions: { ...WORK_ORDER_TEXTS.transitions, ...overrides.transitions },
  flows: { ...WORK_ORDER_TEXTS.flows, ...overrides.flows },
  fieldNames: { ...WORK_ORDER_TEXTS.fieldNames, ...overrides.fieldNames },
  kinds: { ...WORK_ORDER_TEXTS.kinds, ...overrides.kinds },
  approvals: { ...WORK_ORDER_TEXTS.approvals, ...overrides.approvals },
  urgencies: { ...WORK_ORDER_TEXTS.urgencies, ...overrides.urgencies },
  outcomes: { ...WORK_ORDER_TEXTS.outcomes, ...overrides.outcomes },
  coverage: { ...WORK_ORDER_TEXTS.coverage, ...overrides.coverage },
  permissions: { ...WORK_ORDER_TEXTS.permissions, ...overrides.permissions },
});

export type { TransitionKey, WorkOrderTextOverrides, WorkOrderTexts };
export { WORK_ORDER_TEXTS, withWorkOrderTexts };
