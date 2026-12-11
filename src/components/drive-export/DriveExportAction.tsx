"use client";

import React, { useState } from "react";
import { DriveArchiveInfo } from "@/lib/drive-archive";
import { formatDateTime } from "@/lib/utils";
import {
  CloudUpload,
  CheckCircle2,
  ExternalLink,
  Loader2,
  AlertTriangle,
  XCircle,
  FolderCheck,
} from "lucide-react";

export interface DriveExportFeedback {
  kind: "success" | "warning" | "error";
  message: string;
  folderUrl?: string | null;
}

interface DriveExportActionProps {
  type: "maintenance" | "payment";
  recordId: string;
  label: string;
  archive: DriveArchiveInfo;
  onExported: () => Promise<void> | void;
  onFeedback: (feedback: DriveExportFeedback) => void;
  compact?: boolean;
}

export function DriveExportBanner({
  feedback,
  onClose,
}: {
  feedback: DriveExportFeedback | null;
  onClose?: () => void;
}) {
  if (!feedback) return null;

  const styles =
    feedback.kind === "success"
      ? "bg-emerald-950/60 border-emerald-500/60 text-emerald-200"
      : feedback.kind === "warning"
      ? "bg-amber-950/60 border-amber-500/60 text-amber-200"
      : "bg-red-950/60 border-red-500/60 text-red-200";

  return (
    <div className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-semibold animate-fade-in ${styles}`}>
      <div className="flex items-start sm:items-center gap-2.5">
        {feedback.kind === "success" && (
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5 sm:mt-0" />
        )}
        {feedback.kind === "warning" && (
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
        )}
        {feedback.kind === "error" && (
          <XCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5 sm:mt-0" />
        )}
        <span className="leading-relaxed">{feedback.message}</span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {feedback.folderUrl && (
          <a
            href={feedback.folderUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Abrir pasta no Drive
          </a>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 rounded-lg bg-black/30 hover:bg-black/50 text-current text-[11px] font-bold transition"
          >
            Fechar
          </button>
        )}
      </div>
    </div>
  );
}

export function DriveArchivedBadge({
  archive,
  compact = false,
}: {
  archive: DriveArchiveInfo;
  compact?: boolean;
}) {
  if (!archive.archived) return null;

  if (compact) {
    return (
      <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-[11px]">
        <FolderCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="font-bold">Arquivado no Drive</span>
        {archive.archivedAt && (
          <span className="text-[10px] text-emerald-400/80">
            ({formatDateTime(archive.archivedAt)})
          </span>
        )}
        {archive.folderUrl && (
          <a
            href={archive.folderUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 underline font-bold text-white hover:text-emerald-200 ml-1"
          >
            Abrir pasta
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <FolderCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div>
          <span className="text-xs font-black text-emerald-300 block">
            Arquivado no Google Drive
          </span>
          <span className="text-[11px] text-zinc-300 block mt-0.5">
            Exportado em:{" "}
            <strong className="text-white">
              {archive.archivedAt ? formatDateTime(archive.archivedAt) : "Data registrada"}
            </strong>{" "}
            • As imagens foram removidas do aplicativo após confirmação no Drive.
          </span>
        </div>
      </div>

      {archive.folderUrl && (
        <a
          href={archive.folderUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm transition shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Abrir pasta no Drive
        </a>
      )}
    </div>
  );
}

export function DriveExportAction({
  type,
  recordId,
  label,
  archive,
  onExported,
  onFeedback,
  compact = false,
}: DriveExportActionProps) {
  const [isExporting, setIsExporting] = useState(false);

  if (archive.archived) {
    return <DriveArchivedBadge archive={archive} compact={compact} />;
  }

  const handleExport = async () => {
    if (isExporting) return;

    const confirmed = window.confirm(
      `Exportar "${label}" para o Google Drive?\n\n` +
        `• As fotos e a ficha completa serão enviadas para a pasta "Seven Drive - Arquivo".\n` +
        `• O sistema vai conferir a quantidade e o tamanho de todos os arquivos no Drive.\n` +
        `• SÓ DEPOIS da confirmação 100%, as fotos serão apagadas do aplicativo.\n\n` +
        `Deseja continuar?`
    );

    if (!confirmed) return;

    setIsExporting(true);
    try {
      const res = await fetch("/api/export-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, id: recordId }),
      });

      const data = await res.json().catch(() => null);

      if (!data) {
        onFeedback({
          kind: "error",
          message:
            "Resposta inválida do servidor ao exportar para o Google Drive. Nenhuma foto foi apagada.",
        });
        return;
      }

      if (data.notConfigured) {
        onFeedback({
          kind: "warning",
          message:
            data.message ||
            "A exportação para o Google Drive ainda não está configurada. Nenhuma foto foi apagada.",
        });
        return;
      }

      if (!res.ok || !data.ok) {
        const extra =
          Array.isArray(data.details) && data.details.length > 0
            ? ` (${data.details.join("; ")})`
            : "";
        onFeedback({
          kind: "error",
          message: `${data.message || "Falha ao exportar para o Google Drive."}${extra}`,
          folderUrl: data.folderUrl || null,
        });
        return;
      }

      await onExported();
      onFeedback({
        kind: "success",
        message:
          data.message ||
          "Exportação concluída e verificada no Google Drive! Fotos removidas do aplicativo.",
        folderUrl: data.folderUrl || null,
      });
    } catch (err: any) {
      onFeedback({
        kind: "error",
        message: `Erro de conexão ao tentar exportar para o Google Drive (${err?.message || "rede"}). Nenhuma foto foi apagada.`,
      });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={isExporting}
      onClick={handleExport}
      className={
        compact
          ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/80 disabled:opacity-60 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold transition"
          : "w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900/80 disabled:opacity-60 text-emerald-300 border border-emerald-500/50 font-bold text-xs transition"
      }
      title="Enviar fotos e ficha para o Google Drive, verificar e limpar do aplicativo"
    >
      {isExporting ? (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          <span>Exportando...</span>
        </>
      ) : (
        <>
          <CloudUpload className="w-3.5 h-3.5 text-emerald-400" />
          <span>Exportar para o Drive</span>
        </>
      )}
    </button>
  );
}
