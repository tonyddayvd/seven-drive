"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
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
  X,
  ShieldCheck,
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

type ModalPhase =
  | { step: "confirm" }
  | { step: "loading" }
  | { step: "warning"; message: string }
  | { step: "error"; message: string; folderUrl?: string | null }
  | { step: "success"; message: string; folderUrl?: string | null; folderPath?: string | null };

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
    <div
      role="alert"
      className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-semibold animate-fade-in ${styles}`}
    >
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
  const [modalOpen, setModalOpen] = useState(false);
  const [phase, setPhase] = useState<ModalPhase>({ step: "confirm" });
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (archive.archived) {
    return <DriveArchivedBadge archive={archive} compact={compact} />;
  }

  const openModal = () => {
    setPhase({ step: "confirm" });
    setModalOpen(true);
  };

  const closeModal = () => {
    if (phase.step === "loading") return;
    setModalOpen(false);
  };

  const handleConfirmExport = async () => {
    if (phase.step === "loading") return;
    setPhase({ step: "loading" });

    try {
      const res = await fetch("/api/export-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, id: recordId }),
      });

      const data = await res.json().catch(() => null);

      if (!data) {
        const msg =
          "Resposta inválida do servidor ao exportar para o Google Drive. Nenhuma foto foi apagada do aplicativo.";
        setPhase({ step: "error", message: msg });
        onFeedback({ kind: "error", message: msg });
        return;
      }

      if (data.notConfigured) {
        const msg =
          data.message ||
          "Exportação ainda não configurada — faltam as credenciais OAuth2 do Google Drive na Vercel (GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET e GOOGLE_OAUTH_REFRESH_TOKEN). Nenhuma foto foi apagada do aplicativo.";
        setPhase({ step: "warning", message: msg });
        onFeedback({ kind: "warning", message: msg });
        return;
      }

      if (!res.ok || !data.ok) {
        const extra =
          Array.isArray(data.details) && data.details.length > 0
            ? ` (${data.details.join("; ")})`
            : "";
        const msg = `${data.message || "Falha ao exportar para o Google Drive."}${extra}`;
        setPhase({ step: "error", message: msg, folderUrl: data.folderUrl || null });
        onFeedback({
          kind: "error",
          message: msg,
          folderUrl: data.folderUrl || null,
        });
        return;
      }

      await onExported();
      const successMsg =
        data.message ||
        "Exportação concluída e verificada no Google Drive! Fotos removidas do aplicativo.";
      setPhase({
        step: "success",
        message: successMsg,
        folderUrl: data.folderUrl || null,
        folderPath: data.folderPath || null,
      });
      onFeedback({
        kind: "success",
        message: successMsg,
        folderUrl: data.folderUrl || null,
      });
    } catch (err: any) {
      const msg = `Erro de conexão ao tentar exportar para o Google Drive (${err?.message || "rede"}). Nenhuma foto foi apagada do aplicativo.`;
      setPhase({ step: "error", message: msg });
      onFeedback({ kind: "error", message: msg });
    }
  };

  const modalNode =
    modalOpen && mounted
      ? createPortal(
          <div
            className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="drive-export-modal-title"
            onClick={closeModal}
          >
            <div
              className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl space-y-5 text-left"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Cabeçalho do Modal */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-zinc-800">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      phase.step === "warning"
                        ? "bg-amber-500/20 text-amber-400"
                        : phase.step === "error"
                        ? "bg-red-500/20 text-red-400"
                        : "bg-emerald-500/20 text-emerald-400"
                    }`}
                  >
                    {phase.step === "warning" ? (
                      <AlertTriangle className="w-5 h-5" />
                    ) : phase.step === "error" ? (
                      <XCircle className="w-5 h-5" />
                    ) : phase.step === "success" ? (
                      <FolderCheck className="w-5 h-5" />
                    ) : (
                      <CloudUpload className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <h3
                      id="drive-export-modal-title"
                      className="text-base font-black text-white leading-tight"
                    >
                      {phase.step === "warning"
                        ? "Exportação ainda não configurada"
                        : phase.step === "error"
                        ? "Não foi possível exportar"
                        : phase.step === "success"
                        ? "Arquivado no Google Drive!"
                        : "Exportar para o Google Drive"}
                    </h3>
                    <p className="text-[11px] text-zinc-400 mt-0.5 break-words">{label}</p>
                  </div>
                </div>

                {phase.step !== "loading" && (
                  <button
                    type="button"
                    onClick={closeModal}
                    className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition"
                    aria-label="Fechar"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Corpo conforme a etapa */}
              {phase.step === "confirm" && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2 text-xs text-zinc-300 leading-relaxed">
                    <p className="font-bold text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      Como funciona o arquivamento seguro:
                    </p>
                    <ul className="space-y-1.5 text-[11px] text-zinc-300 list-disc pl-4">
                      <li>
                        Cria a pasta organizada dentro de{" "}
                        <strong className="text-white">Seven Drive - Arquivo</strong> (sem duplicar).
                      </li>
                      <li>
                        Envia todas as fotos do registro + a ficha completa{" "}
                        <code className="text-emerald-300">00-ficha-resumo.txt</code>.
                      </li>
                      <li>
                        Confere quantidade e tamanho exato de todos os arquivos no Google Drive.
                      </li>
                      <li>
                        <strong className="text-amber-300">
                          Somente após confirmação 100%
                        </strong>
                        , remove as fotos do aplicativo e mantém o link da pasta do Drive.
                      </li>
                    </ul>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmExport}
                      className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-emerald-600/25 transition"
                    >
                      <CloudUpload className="w-4 h-4" />
                      <span>Confirmar e Exportar</span>
                    </button>
                  </div>
                </div>
              )}

              {phase.step === "loading" && (
                <div className="py-6 text-center space-y-3">
                  <Loader2 className="w-9 h-9 animate-spin text-emerald-400 mx-auto" />
                  <p className="text-sm font-bold text-white">
                    Enviando e verificando no Google Drive...
                  </p>
                  <p className="text-xs text-zinc-400">
                    Aguarde enquanto os arquivos são enviados e conferidos. Nenhuma foto será apagada sem confirmação completa.
                  </p>
                </div>
              )}

              {phase.step === "warning" && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-amber-950/50 border border-amber-500/50 text-amber-100 text-xs leading-relaxed space-y-2">
                    <p className="font-bold text-amber-300">
                      Exportação ainda não configurada
                    </p>
                    <p>{phase.message}</p>
                    <p className="text-[11px] text-emerald-300 font-semibold pt-1">
                      ✓ Nenhuma foto foi apagada do aplicativo.
                    </p>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-zinc-800">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition"
                    >
                      Entendi
                    </button>
                  </div>
                </div>
              )}

              {phase.step === "error" && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/50 text-red-100 text-xs leading-relaxed space-y-2">
                    <p>{phase.message}</p>
                    <p className="text-[11px] text-emerald-300 font-semibold pt-1">
                      ✓ Suas fotos continuam salvas no aplicativo.
                    </p>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold transition"
                    >
                      Fechar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmExport}
                      className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition"
                    >
                      Tentar novamente
                    </button>
                  </div>
                </div>
              )}

              {phase.step === "success" && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-emerald-950/50 border border-emerald-500/50 text-emerald-100 text-xs leading-relaxed space-y-2">
                    <p>{phase.message}</p>
                    {phase.folderPath && (
                      <p className="text-[11px] text-zinc-300 font-mono bg-black/40 p-2 rounded-lg border border-zinc-800 break-all">
                        Seven Drive - Arquivo / {phase.folderPath}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-800">
                    {phase.folderUrl && (
                      <a
                        href={phase.folderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Abrir pasta no Drive
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={closeModal}
                      className="px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition"
                    >
                      Concluir
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        className={
          compact
            ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border border-emerald-500/40 text-[11px] font-bold transition"
            : "w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border border-emerald-500/50 font-bold text-xs transition"
        }
        title="Enviar fotos e ficha para o Google Drive, verificar e limpar do aplicativo"
      >
        <CloudUpload className="w-3.5 h-3.5 text-emerald-400" />
        <span>Exportar para o Drive</span>
      </button>
      {modalNode}
    </>
  );
}
