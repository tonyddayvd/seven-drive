import { NextResponse } from "next/server";
import { Readable } from "stream";
import { google, drive_v3 } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import {
  DEFAULT_GOOGLE_DRIVE_ROOT_FOLDER_ID,
  appendDriveArchiveTag,
  buildMaintenanceDrivePath,
  buildPaymentDrivePath,
  extractDateOnly,
  formatBRLForDrive,
  getPaymentDriveArchive,
  parseDriveArchive,
} from "@/lib/drive-archive";

export const runtime = "nodejs";
export const maxDuration = 60;

interface ServiceAccountCredentials {
  client_email: string;
  private_key: string;
  project_id?: string;
}

interface PreparedFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

function getDriveConfigStatus(): {
  configured: boolean;
  rootFolderId: string;
  credentials: ServiceAccountCredentials | null;
  missing: string[];
  parseError?: string;
} {
  const rootFolderId =
    (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID || "").trim() ||
    DEFAULT_GOOGLE_DRIVE_ROOT_FOLDER_ID;
  const rawKey = (process.env.GOOGLE_SERVICE_ACCOUNT_KEY || "").trim();

  const missing: string[] = [];
  if (!process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID?.trim()) {
    // Temos o fallback conhecido da pasta raiz, mas avisamos se não está explícito quando falta a chave
  }
  if (!rawKey) {
    missing.push("GOOGLE_SERVICE_ACCOUNT_KEY");
    return { configured: false, rootFolderId, credentials: null, missing };
  }

  try {
    let jsonStr = rawKey;
    // Suporta chave em Base64 caso o usuário tenha codificado ao configurar na Vercel
    if (!jsonStr.startsWith("{") && !jsonStr.startsWith('"')) {
      const decoded = Buffer.from(jsonStr, "base64").toString("utf8").trim();
      if (decoded.startsWith("{")) {
        jsonStr = decoded;
      }
    }
    // Remove aspas externas extras caso tenham sido coladas acidentalmente
    if (jsonStr.startsWith('"') && jsonStr.endsWith('"')) {
      jsonStr = JSON.parse(jsonStr);
    }

    const parsed = JSON.parse(jsonStr) as Partial<ServiceAccountCredentials>;
    if (!parsed.client_email || !parsed.private_key) {
      return {
        configured: false,
        rootFolderId,
        credentials: null,
        missing: ["GOOGLE_SERVICE_ACCOUNT_KEY (JSON incompleto: faltam client_email ou private_key)"],
        parseError: "JSON da conta de serviço não contém client_email e private_key.",
      };
    }

    return {
      configured: true,
      rootFolderId,
      credentials: {
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, "\n"),
        project_id: parsed.project_id,
      },
      missing: [],
    };
  } catch (err: any) {
    return {
      configured: false,
      rootFolderId,
      credentials: null,
      missing: ["GOOGLE_SERVICE_ACCOUNT_KEY (JSON inválido)"],
      parseError: err?.message || "Erro ao interpretar GOOGLE_SERVICE_ACCOUNT_KEY.",
    };
  }
}

function getExtensionFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("heic")) return "heic";
  return "bin";
}

async function resolveMediaToFile(
  baseName: string,
  source: string | null | undefined
): Promise<PreparedFile | null> {
  if (!source || typeof source !== "string") return null;
  const trimmed = source.trim();
  if (!trimmed) return null;

  // Caso 1: Data URL Base64 (padrão salvo pelo Seven Drive no Supabase)
  if (trimmed.startsWith("data:")) {
    const match = trimmed.match(/^data:([^;]+);base64,([\s\S]+)$/);
    if (!match) {
      throw new Error(`Formato base64 inválido para o arquivo "${baseName}".`);
    }
    const mimeType = match[1].trim() || "image/jpeg";
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length === 0) {
      throw new Error(`Arquivo "${baseName}" está vazio após decodificação.`);
    }
    const ext = getExtensionFromMime(mimeType);
    return {
      name: `${baseName}.${ext}`,
      mimeType,
      buffer,
    };
  }

  // Caso 2: URL HTTP/HTTPS externa
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(trimmed, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Não foi possível baixar a imagem "${baseName}" (HTTP ${res.status}).`);
      }
      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length === 0) {
        throw new Error(`Imagem "${baseName}" retornou 0 bytes.`);
      }
      const mimeType =
        (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
      const ext = getExtensionFromMime(mimeType);
      return {
        name: `${baseName}.${ext}`,
        mimeType,
        buffer,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  return null;
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  drive: drive_v3.Drive,
  folderName: string,
  parentId: string
): Promise<{ id: string; webViewLink: string }> {
  const escapedName = escapeDriveQueryValue(folderName);
  const query = `name = '${escapedName}' and '${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;

  const listRes = await drive.files.list({
    q: query,
    fields: "files(id, name, webViewLink)",
    pageSize: 5,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  const existing = listRes.data.files?.[0];
  if (existing?.id) {
    return {
      id: existing.id,
      webViewLink:
        existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const createRes = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    },
    fields: "id, webViewLink",
    supportsAllDrives: true,
  });

  if (!createRes.data.id) {
    throw new Error(`Falha ao criar a pasta "${folderName}" no Google Drive.`);
  }

  return {
    id: createRes.data.id,
    webViewLink:
      createRes.data.webViewLink ||
      `https://drive.google.com/drive/folders/${createRes.data.id}`,
  };
}

function formatDateTimeBR(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}

function formatDateBR(dateStr?: string | null): string {
  if (!dateStr) return "-";
  const only = extractDateOnly(dateStr);
  const [y, m, d] = only.split("-");
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

function translateStatus(status?: string | null): string {
  const map: Record<string, string> = {
    aprovado: "Aprovado",
    concluido: "Concluído",
    solicitado: "Solicitado (Em Análise)",
    recusado: "Recusado",
    confirmado: "Confirmado / Quitado",
    pendente_conferencia: "Pendente de Conferência",
    pendente_envio: "Aguardando Envio",
    atrasado: "Atrasado",
  };
  return (status && map[status]) || status || "-";
}

/**
 * GET /api/export-drive
 * Informa apenas se a integração com o Google Drive está configurada (sem expor segredos).
 */
export async function GET() {
  const cfg = getDriveConfigStatus();
  return NextResponse.json({
    configured: cfg.configured,
    rootFolderId: cfg.rootFolderId,
    missing: cfg.missing,
  });
}

/**
 * POST /api/export-drive
 * Body: { type: "maintenance" | "payment", id: string }
 *
 * Fluxo seguro:
 * 1. Valida configuração da conta de serviço (se ausente, responde amigavelmente sem erro e sem apagar nada).
 * 2. Busca o registro e todas as fotos no Supabase.
 * 3. Cria a estrutura de subpastas estritamente DENTRO da pasta raiz (sem duplicar).
 * 4. Faz upload de todas as fotos + ficha resumo (00-ficha-resumo.txt).
 * 5. Confere no Drive a quantidade e o tamanho exato em bytes de cada arquivo enviado.
 * 6. SÓ DEPOIS da confirmação 100%, marca como arquivado no Supabase e limpa as fotos do banco.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    const type = body?.type as "maintenance" | "payment" | undefined;
    const id = typeof body?.id === "string" ? body.id.trim() : "";

    if (!type || (type !== "maintenance" && type !== "payment") || !id) {
      return NextResponse.json(
        {
          ok: false,
          message: "Parâmetros inválidos. Informe 'type' ('maintenance' ou 'payment') e 'id'.",
        },
        { status: 400 }
      );
    }

    // 1. Verifica se a conta de serviço do Google Drive está configurada
    const cfg = getDriveConfigStatus();
    if (!cfg.configured || !cfg.credentials) {
      return NextResponse.json({
        ok: false,
        notConfigured: true,
        missing: cfg.missing,
        message:
          "A exportação para o Google Drive ainda não está configurada. Configure a variável GOOGLE_SERVICE_ACCOUNT_KEY na Vercel (e compartilhe a pasta raiz com o e-mail da conta de serviço como Editor) para ativar. Nenhuma foto foi apagada do aplicativo.",
      });
    }

    // 2. Conecta no Supabase
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json(
        {
          ok: false,
          message: "Credenciais do Supabase não configuradas no servidor. Nada foi apagado.",
        },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    // 3. Conecta no Google Drive via Conta de Serviço
    const auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: cfg.credentials.client_email,
        private_key: cfg.credentials.private_key,
      },
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    const drive = google.drive({ version: "v3", auth });

    // Valida que a pasta raiz existe e é acessível pela conta de serviço (nunca cria fora dela)
    try {
      const rootCheck = await drive.files.get({
        fileId: cfg.rootFolderId,
        fields: "id, name, mimeType, trashed",
        supportsAllDrives: true,
      });
      if (
        !rootCheck.data.id ||
        rootCheck.data.trashed ||
        rootCheck.data.mimeType !== "application/vnd.google-apps.folder"
      ) {
        return NextResponse.json(
          {
            ok: false,
            message:
              "A pasta raiz configurada no GOOGLE_DRIVE_ROOT_FOLDER_ID não foi encontrada ou não é uma pasta ativa. Nada foi apagado.",
          },
          { status: 400 }
        );
      }
    } catch (rootErr: any) {
      return NextResponse.json(
        {
          ok: false,
          message: `A conta de serviço não conseguiu acessar a pasta raiz "Seven Drive - Arquivo" (${cfg.rootFolderId}). Verifique se a pasta foi compartilhada com o e-mail da conta de serviço como Editor. Detalhe: ${rootErr?.message || "Acesso negado"}. Nenhuma foto foi apagada.`,
        },
        { status: 403 }
      );
    }

    const exportedAtISO = new Date().toISOString();
    let monthFolder = "";
    let typeFolder = "";
    let itemFolder = "";
    const preparedFiles: PreparedFile[] = [];
    let fichaLines: string[] = [];

    // Variáveis para a etapa final de limpeza no Supabase
    let maintenanceRecord: any = null;
    let paymentRecord: any = null;
    let linkedInspections: any[] = [];

    if (type === "maintenance") {
      const { data: maint, error: maintErr } = await supabase
        .from("maintenances")
        .select("*")
        .eq("id", id)
        .single();

      if (maintErr || !maint) {
        return NextResponse.json(
          { ok: false, message: "Registro de revisão/manutenção não encontrado no Supabase." },
          { status: 404 }
        );
      }

      maintenanceRecord = maint;
      const existingArchive = parseDriveArchive(maint.observacoes);
      const hasAnyPhoto = Boolean(maint.foto_nota_url || maint.foto_odometro_url);

      if (existingArchive.archived && !hasAnyPhoto) {
        return NextResponse.json({
          ok: true,
          alreadyArchived: true,
          folderUrl: existingArchive.folderUrl,
          archivedAt: existingArchive.archivedAt,
          message: "Esta revisão/manutenção já foi arquivada anteriormente no Google Drive.",
        });
      }

      const [{ data: vehicle }, { data: driver }] = await Promise.all([
        supabase.from("vehicles").select("*").eq("id", maint.vehicle_id).maybeSingle(),
        maint.driver_id
          ? supabase.from("profiles").select("*").eq("id", maint.driver_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const pathInfo = buildMaintenanceDrivePath(maint, vehicle?.placa);
      monthFolder = pathInfo.monthFolder;
      typeFolder = pathInfo.typeFolder;
      itemFolder = pathInfo.itemFolder;

      const notaFile = await resolveMediaToFile("01-nota-fiscal", maint.foto_nota_url);
      const odoFile = await resolveMediaToFile("02-foto-odometro", maint.foto_odometro_url);

      if (notaFile) preparedFiles.push(notaFile);
      if (odoFile) preparedFiles.push(odoFile);

      fichaLines = [
        "================================================================",
        `SEVEN DRIVE - FICHA DE ARQUIVAMENTO (${pathInfo.isCorrective ? "MANUTENÇÃO CORRETIVA" : "REVISÃO PERIÓDICA"})`,
        "================================================================",
        `ID do Registro:     ${maint.id}`,
        `Tipo:               ${pathInfo.isCorrective ? "Manutenção Corretiva" : "Revisão Periódica"}`,
        `Data Realizada:     ${formatDateBR(maint.data_realizada)} (${extractDateOnly(maint.data_realizada)})`,
        `Veículo:            ${vehicle ? `${vehicle.placa} - ${vehicle.marca} ${vehicle.modelo} (${vehicle.ano})` : maint.vehicle_id}`,
        `Motorista:          ${driver?.full_name || "Locador / Não informado"}`,
        `KM Realizado:       ${Number(maint.km_realizado || 0).toLocaleString("pt-BR")} km`,
        `Item / Serviço:     ${maint.tipo_item}`,
        `Valor:              ${formatBRLForDrive(maint.valor_custo)}`,
        `Status:             ${translateStatus(maint.status)}`,
        `Observações:        ${existingArchive.cleanText || "Nenhuma"}`,
        `Exportado em:       ${formatDateTimeBR(exportedAtISO)} (${exportedAtISO})`,
        "----------------------------------------------------------------",
        `ARQUIVOS ANEXADOS (${preparedFiles.length} foto(s)/documento(s)):`,
        ...(preparedFiles.length > 0
          ? preparedFiles.map(
              (f) => `- ${f.name} (${f.mimeType}, ${(f.buffer.length / 1024).toFixed(1)} KB / ${f.buffer.length} bytes)`
            )
          : ["- Nenhuma foto anexada neste registro (apenas esta ficha foi arquivada)."]),
        "================================================================",
      ];
    } else {
      // type === "payment" (Pagamento Semanal / Vistoria)
      const { data: payment, error: payErr } = await supabase
        .from("payments")
        .select("*")
        .eq("id", id)
        .single();

      if (payErr || !payment) {
        return NextResponse.json(
          { ok: false, message: "Pagamento semanal não encontrado no Supabase." },
          { status: 404 }
        );
      }

      paymentRecord = payment;

      const [{ data: vehicle }, { data: driver }, { data: inspectionsList }] = await Promise.all([
        supabase.from("vehicles").select("*").eq("id", payment.vehicle_id).maybeSingle(),
        supabase.from("profiles").select("*").eq("id", payment.driver_id).maybeSingle(),
        supabase
          .from("inspections")
          .select("*")
          .eq("payment_id", payment.id)
          .order("created_at", { ascending: false }),
      ]);

      linkedInspections = inspectionsList || [];
      const primaryInspection = linkedInspections[0] || null;

      const existingArchive = getPaymentDriveArchive(
        payment.observacao_admin,
        primaryInspection?.observacoes
      );
      const hasInspectionPhotos = linkedInspections.some(
        (insp) =>
          insp.foto_odometro_url ||
          insp.foto_frente_url ||
          insp.foto_lateral_esq_url ||
          insp.foto_lateral_dir_url ||
          insp.foto_traseira_url ||
          insp.foto_interior_url
      );
      const hasAnyPhoto = Boolean(payment.comprovante_url || hasInspectionPhotos);

      if (existingArchive.archived && !hasAnyPhoto) {
        return NextResponse.json({
          ok: true,
          alreadyArchived: true,
          folderUrl: existingArchive.folderUrl,
          archivedAt: existingArchive.archivedAt,
          message: "Este pagamento semanal / vistoria já foi arquivado anteriormente no Google Drive.",
        });
      }

      const pathInfo = buildPaymentDrivePath(payment, vehicle?.placa, driver?.full_name);
      monthFolder = pathInfo.monthFolder;
      typeFolder = pathInfo.typeFolder;
      itemFolder = pathInfo.itemFolder;

      const compFile = await resolveMediaToFile(
        "01-comprovante-pagamento",
        payment.comprovante_url
      );
      if (compFile) preparedFiles.push(compFile);

      if (primaryInspection) {
        const inspMedia = [
          ["02-vistoria-odometro", primaryInspection.foto_odometro_url],
          ["03-vistoria-frente", primaryInspection.foto_frente_url],
          ["04-vistoria-lateral-esq", primaryInspection.foto_lateral_esq_url],
          ["05-vistoria-lateral-dir", primaryInspection.foto_lateral_dir_url],
          ["06-vistoria-traseira", primaryInspection.foto_traseira_url],
          ["07-vistoria-interior", primaryInspection.foto_interior_url],
        ] as const;

        for (const [name, src] of inspMedia) {
          const mediaFile = await resolveMediaToFile(name, src);
          if (mediaFile) preparedFiles.push(mediaFile);
        }
      }

      const cleanAdminObs = parseDriveArchive(payment.observacao_admin).cleanText;
      const cleanInspObs = parseDriveArchive(primaryInspection?.observacoes).cleanText;

      fichaLines = [
        "================================================================",
        "SEVEN DRIVE - FICHA DE ARQUIVAMENTO (PAGAMENTO SEMANAL / VISTORIA)",
        "================================================================",
        `ID do Pagamento:    ${payment.id}`,
        `ID da Vistoria:     ${primaryInspection?.id || "Sem vistoria vinculada"}`,
        `Data Vencimento:    ${formatDateBR(payment.data_vencimento)} (${extractDateOnly(payment.data_vencimento)})`,
        `Data Pagamento:     ${payment.data_pagamento ? formatDateTimeBR(payment.data_pagamento) : "Não registrada"}`,
        `Semana/Ano:         ${payment.semana_ano || "-"}`,
        `Veículo:            ${vehicle ? `${vehicle.placa} - ${vehicle.marca} ${vehicle.modelo} (${vehicle.ano})` : payment.vehicle_id}`,
        `Motorista:          ${driver?.full_name || "Não informado"}${driver?.cpf ? ` (CPF: ${driver.cpf})` : ""}`,
        `KM na Vistoria:     ${primaryInspection ? `${Number(primaryInspection.km_registrado || 0).toLocaleString("pt-BR")} km` : "Não informado"}`,
        `Item:               Aluguel Semanal + Vistoria Digital`,
        `Valor:              ${formatBRLForDrive(payment.valor)}`,
        `Status Pagamento:   ${translateStatus(payment.status)}`,
        `Status Vistoria:    ${primaryInspection?.status_conferencia || "-"}`,
        `Obs. do Motorista:  ${cleanInspObs || "Nenhuma"}`,
        `Obs. do Gestor:     ${cleanAdminObs || "Nenhuma"}`,
        `Exportado em:       ${formatDateTimeBR(exportedAtISO)} (${exportedAtISO})`,
        "----------------------------------------------------------------",
        `ARQUIVOS ANEXADOS (${preparedFiles.length} foto(s)/comprovante(s)):`,
        ...(preparedFiles.length > 0
          ? preparedFiles.map(
              (f) => `- ${f.name} (${f.mimeType}, ${(f.buffer.length / 1024).toFixed(1)} KB / ${f.buffer.length} bytes)`
            )
          : ["- Nenhuma foto ou comprovante anexado neste registro (apenas esta ficha foi arquivada)."]),
        "================================================================",
      ];
    }

    // Adiciona a ficha resumo como arquivo obrigatório
    const fichaBuffer = Buffer.from(fichaLines.join("\n"), "utf8");
    const filesToUpload: PreparedFile[] = [
      {
        name: "00-ficha-resumo.txt",
        mimeType: "text/plain",
        buffer: fichaBuffer,
      },
      ...preparedFiles,
    ];

    // 4. Cria (ou reaproveita) a hierarquia de pastas ESTRITAMENTE DENTRO da pasta raiz
    const monthDir = await findOrCreateFolder(drive, monthFolder, cfg.rootFolderId);
    const typeDir = await findOrCreateFolder(drive, typeFolder, monthDir.id);
    const itemDir = await findOrCreateFolder(drive, itemFolder, typeDir.id);

    // Lista arquivos já existentes na pasta do item para evitar duplicação
    const existingFilesRes = await drive.files.list({
      q: `'${itemDir.id}' in parents and trashed = false`,
      fields: "files(id, name, size)",
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    const existingByName = new Map<string, { id: string; size: number }>();
    for (const f of existingFilesRes.data.files || []) {
      if (f.name && f.id) {
        existingByName.set(f.name, { id: f.id, size: Number(f.size || 0) });
      }
    }

    // 5. Sobe todos os arquivos (ou atualiza se existir com tamanho diferente; reutiliza se idêntico)
    for (const file of filesToUpload) {
      const existing = existingByName.get(file.name);
      if (existing && existing.size === file.buffer.length && existing.size > 0) {
        // Já existe com mesmo nome e mesmo tamanho: não duplica
        continue;
      }

      const media = {
        mimeType: file.mimeType,
        body: Readable.from(file.buffer),
      };

      if (existing?.id) {
        await drive.files.update({
          fileId: existing.id,
          media,
          fields: "id, name, size",
          supportsAllDrives: true,
        });
      } else {
        await drive.files.create({
          requestBody: {
            name: file.name,
            parents: [itemDir.id],
          },
          media,
          fields: "id, name, size",
          supportsAllDrives: true,
        });
      }
    }

    // 6. VERIFICAÇÃO RIGOROSA NO GOOGLE DRIVE ANTES DE APAGAR QUALQUER COISA DO SUPABASE
    const verifyRes = await drive.files.list({
      q: `'${itemDir.id}' in parents and trashed = false`,
      fields: "files(id, name, size, mimeType)",
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });

    const driveFiles = verifyRes.data.files || [];
    const verifiedMap = new Map<string, { id: string; size: number }>();
    for (const df of driveFiles) {
      if (df.name && df.id) {
        verifiedMap.set(df.name, { id: df.id, size: Number(df.size || 0) });
      }
    }

    const verificationErrors: string[] = [];
    let verifiedBytesTotal = 0;

    for (const expected of filesToUpload) {
      const found = verifiedMap.get(expected.name);
      if (!found) {
        verificationErrors.push(`Arquivo ausente no Drive: ${expected.name}`);
      } else if (found.size <= 0 || found.size !== expected.buffer.length) {
        verificationErrors.push(
          `Tamanho divergente para ${expected.name} (esperado: ${expected.buffer.length} bytes, encontrado no Drive: ${found.size} bytes)`
        );
      } else {
        verifiedBytesTotal += found.size;
      }
    }

    if (verificationErrors.length > 0 || verifiedMap.size < filesToUpload.length) {
      // FALHA NA VERIFICAÇÃO: NÃO APAGA NADA DO SUPABASE!
      return NextResponse.json(
        {
          ok: false,
          message:
            "A verificação pós-upload no Google Drive falhou. Nenhuma foto foi apagada do aplicativo para sua segurança.",
          details: verificationErrors,
          folderUrl: itemDir.webViewLink,
        },
        { status: 500 }
      );
    }

    // 7. CONFIRMADO 100%: Agora marca como "Arquivado no Drive" e limpa as fotos do Supabase
    const folderUrl = itemDir.webViewLink;

    if (type === "maintenance" && maintenanceRecord) {
      const updatedObs = appendDriveArchiveTag(
        maintenanceRecord.observacoes,
        exportedAtISO,
        folderUrl
      );
      const { error: cleanErr } = await supabase
        .from("maintenances")
        .update({
          foto_nota_url: null,
          foto_odometro_url: null,
          observacoes: updatedObs,
        })
        .eq("id", maintenanceRecord.id);

      if (cleanErr) {
        return NextResponse.json(
          {
            ok: false,
            message: `Os arquivos foram enviados e verificados no Google Drive, mas houve erro ao limpar o registro no Supabase: ${cleanErr.message}`,
            folderUrl,
          },
          { status: 500 }
        );
      }
    } else if (type === "payment" && paymentRecord) {
      const updatedPaymentObs = appendDriveArchiveTag(
        paymentRecord.observacao_admin,
        exportedAtISO,
        folderUrl
      );

      const { error: payCleanErr } = await supabase
        .from("payments")
        .update({
          comprovante_url: null,
          observacao_admin: updatedPaymentObs,
          updated_at: new Date().toISOString(),
        })
        .eq("id", paymentRecord.id);

      if (payCleanErr) {
        return NextResponse.json(
          {
            ok: false,
            message: `Os arquivos foram enviados e verificados no Google Drive, mas houve erro ao limpar o pagamento no Supabase: ${payCleanErr.message}`,
            folderUrl,
          },
          { status: 500 }
        );
      }

      for (const insp of linkedInspections) {
        const updatedInspObs = appendDriveArchiveTag(
          insp.observacoes,
          exportedAtISO,
          folderUrl
        );
        // Usa string vazia "" nas colunas de foto para respeitar eventual constraint NOT NULL no schema
        const { error: inspCleanErr } = await supabase
          .from("inspections")
          .update({
            foto_frente_url: "",
            foto_lateral_esq_url: "",
            foto_lateral_dir_url: "",
            foto_traseira_url: "",
            foto_interior_url: "",
            foto_odometro_url: "",
            observacoes: updatedInspObs,
          })
          .eq("id", insp.id);

        if (inspCleanErr) {
          return NextResponse.json(
            {
              ok: false,
              message: `Os arquivos foram verificados no Google Drive e o comprovante foi limpo, mas houve erro ao limpar a vistoria ${insp.id}: ${inspCleanErr.message}`,
              folderUrl,
            },
            { status: 500 }
          );
        }
      }
    }

    return NextResponse.json({
      ok: true,
      folderId: itemDir.id,
      folderUrl,
      folderPath: `${monthFolder} / ${typeFolder} / ${itemFolder}`,
      archivedAt: exportedAtISO,
      verifiedFilesCount: filesToUpload.length,
      totalBytes: verifiedBytesTotal,
      files: filesToUpload.map((f) => ({ name: f.name, size: f.buffer.length })),
      message: `Exportação concluída! ${filesToUpload.length} arquivo(s) verificado(s) no Google Drive (${(
        verifiedBytesTotal / 1024
      ).toFixed(1)} KB) e fotos removidas do aplicativo.`,
    });
  } catch (err: any) {
    console.error("Erro na rota /api/export-drive:", err);
    const rawMsg = err?.message || "Erro inesperado ao exportar para o Google Drive.";
    const isQuotaError =
      rawMsg.toLowerCase().includes("storagequotaexceeded") ||
      rawMsg.toLowerCase().includes("service accounts do not have storage quota");

    return NextResponse.json(
      {
        ok: false,
        message: isQuotaError
          ? "O Google Drive recusou o upload pela cota da Conta de Serviço (contas Gmail pessoais exigem Drive Compartilhado do Google Workspace ou autenticação OAuth). Nenhuma foto foi apagada do aplicativo."
          : `Erro ao exportar para o Google Drive: ${rawMsg}. Nenhuma foto foi apagada do aplicativo.`,
      },
      { status: 500 }
    );
  }
}
