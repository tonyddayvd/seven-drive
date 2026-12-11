export interface DriveArchiveInfo {
  archived: boolean;
  archivedAt: string | null;
  folderUrl: string | null;
  cleanText: string;
  rawTag: string | null;
}

const DRIVE_ARCHIVE_REGEX = /\[DRIVE_ARCHIVE\|([^|\]]+)\|([^\]]+)\]/;

export const DEFAULT_GOOGLE_DRIVE_ROOT_FOLDER_ID = "1H2SHGFHK23mUpQNvanJuziKmvCROgqi8";

/**
 * Extrai metadados de arquivamento no Google Drive de um campo de texto (observacoes / observacao_admin)
 * sem expor a tag interna na interface do usuário.
 */
export function parseDriveArchive(text?: string | null): DriveArchiveInfo {
  if (!text) {
    return {
      archived: false,
      archivedAt: null,
      folderUrl: null,
      cleanText: "",
      rawTag: null,
    };
  }

  const match = text.match(DRIVE_ARCHIVE_REGEX);
  if (!match) {
    return {
      archived: false,
      archivedAt: null,
      folderUrl: null,
      cleanText: text.trim(),
      rawTag: null,
    };
  }

  const cleanText = text.replace(DRIVE_ARCHIVE_REGEX, "").replace(/\s{2,}/g, " ").trim();
  return {
    archived: true,
    archivedAt: match[1] || null,
    folderUrl: match[2] || null,
    cleanText,
    rawTag: match[0],
  };
}

/**
 * Verifica se um registro (pagamento + vistoria opcional) já está arquivado no Google Drive.
 */
export function getPaymentDriveArchive(
  paymentObs?: string | null,
  inspectionObs?: string | null
): DriveArchiveInfo {
  const fromPayment = parseDriveArchive(paymentObs);
  if (fromPayment.archived) return fromPayment;
  const fromInspection = parseDriveArchive(inspectionObs);
  if (fromInspection.archived) return fromInspection;
  return fromPayment;
}

/**
 * Anexa ou substitui a tag de arquivamento do Google Drive preservando observações existentes.
 */
export function appendDriveArchiveTag(
  existingText: string | null | undefined,
  archivedAt: string,
  folderUrl: string
): string {
  const parsed = parseDriveArchive(existingText);
  const tag = `[DRIVE_ARCHIVE|${archivedAt}|${folderUrl}]`;
  return parsed.cleanText ? `${parsed.cleanText} ${tag}` : tag;
}

/**
 * Preserva a tag de arquivamento original caso o gestor edite o texto visível de observações.
 */
export function preserveDriveArchiveTag(
  originalText: string | null | undefined,
  editedCleanText: string
): string {
  const parsed = parseDriveArchive(originalText);
  const trimmed = (editedCleanText || "").trim();
  if (!parsed.archived || !parsed.rawTag) return trimmed;
  return trimmed ? `${trimmed} ${parsed.rawTag}` : parsed.rawTag;
}

/**
 * Identifica se uma manutenção é corretiva ("Manutenções") ou periódica ("Revisões").
 */
export function isMaintenanceCorrective(maint: {
  categoria?: string | null;
  observacoes?: string | null;
}): boolean {
  if (maint.categoria === "corretiva") return true;
  if (maint.observacoes && maint.observacoes.toUpperCase().includes("[CORRETIVA")) return true;
  return false;
}

/**
 * Sanitiza nomes de pastas/arquivos para o Google Drive removendo barras e caracteres de controle.
 */
export function sanitizeDriveName(value: string): string {
  return value
    .replace(/[\/\\:*?"<>|]/g, "-")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * Formata valor em reais com espaço normal (sem espaço inseparável \u00A0) para nomes de pasta limpos.
 */
export function formatBRLForDrive(value: number | string | null | undefined): string {
  const num = Number(value || 0);
  const formatted = num.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `R$ ${formatted}`;
}

/**
 * Extrai YYYY-MM-DD seguro de uma string de data ISO ou DATE.
 */
export function extractDateOnly(dateStr?: string | null): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    return dateStr.slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Constrói os 3 níveis de subpasta dentro da pasta raiz do Google Drive para uma Revisão ou Manutenção:
 * - Revisões:    YYYY-MM / Revisões / YYYY-MM-DD - Item - PLACA - KM km
 * - Manutenções: YYYY-MM / Manutenções / YYYY-MM-DD - Item - PLACA
 */
export function buildMaintenanceDrivePath(
  maint: {
    tipo_item: string;
    data_realizada: string;
    km_realizado: number;
    categoria?: string | null;
    observacoes?: string | null;
  },
  placa?: string | null
): { monthFolder: string; typeFolder: string; itemFolder: string; isCorrective: boolean } {
  const dateOnly = extractDateOnly(maint.data_realizada);
  const monthFolder = dateOnly.slice(0, 7);
  const cleanPlaca = sanitizeDriveName((placa || "SEM-PLACA").toUpperCase());
  const cleanItem = sanitizeDriveName(maint.tipo_item || "Serviço");
  const isCorrective = isMaintenanceCorrective(maint);

  if (isCorrective) {
    return {
      monthFolder,
      typeFolder: "Manutenções",
      itemFolder: sanitizeDriveName(`${dateOnly} - ${cleanItem} - ${cleanPlaca}`),
      isCorrective: true,
    };
  }

  const kmNumber = Number(maint.km_realizado || 0);
  return {
    monthFolder,
    typeFolder: "Revisões",
    itemFolder: sanitizeDriveName(`${dateOnly} - ${cleanItem} - ${cleanPlaca} - ${kmNumber} km`),
    isCorrective: false,
  };
}

/**
 * Constrói os 3 níveis de subpasta dentro da pasta raiz do Google Drive para Pagamento Semanal / Vistoria:
 * - YYYY-MM / Pagamentos Semanais - Vistorias / YYYY-MM-DD - Motorista - R$ 610,00 - PLACA
 */
export function buildPaymentDrivePath(
  payment: {
    data_vencimento: string;
    valor: number;
  },
  placa?: string | null,
  driverFullName?: string | null
): { monthFolder: string; typeFolder: string; itemFolder: string } {
  const dateOnly = extractDateOnly(payment.data_vencimento);
  const monthFolder = dateOnly.slice(0, 7);
  const cleanPlaca = sanitizeDriveName((placa || "SEM-PLACA").toUpperCase());
  const firstName = sanitizeDriveName(
    (driverFullName || "Motorista").trim().split(/\s+/)[0] || "Motorista"
  );
  const formattedVal = formatBRLForDrive(payment.valor);

  return {
    monthFolder,
    typeFolder: "Pagamentos Semanais - Vistorias",
    itemFolder: sanitizeDriveName(`${dateOnly} - ${firstName} - ${formattedVal} - ${cleanPlaca}`),
  };
}
