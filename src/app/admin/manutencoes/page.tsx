"use client";

import React, { useState } from "react";
import { useSevenDrive } from "@/lib/store";
import { Maintenance, MaintenanceRule } from "@/types/database";
import { formatCurrency, formatKM, formatDate, formatPlate } from "@/lib/utils";
import { parseDriveArchive, preserveDriveArchiveTag } from "@/lib/drive-archive";
import {
  DriveArchivedBadge,
  DriveExportAction,
  DriveExportBanner,
  DriveExportFeedback,
} from "@/components/drive-export/DriveExportAction";
import {
  Wrench,
  Plus,
  AlertTriangle,
  CheckCircle2,
  Sliders,
  Car,
  BellRing,
  FileText,
  Clock,
  X,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Eye,
  RefreshCw,
  Pencil,
  Save,
} from "lucide-react";

export default function ManutencoesPage() {
  const {
    vehicles,
    profiles,
    payments,
    maintenanceRules,
    maintenances,
    activeAlerts,
    addMaintenanceRule,
    updateMaintenanceRule,
    addMaintenance,
    updateMaintenance,
    deleteMaintenance,
    updateVehicle,
    updatePayment,
    triggerBrowserNotification,
    refreshDataFromCloud,
  } = useSevenDrive();

  const [isRuleModalOpen, setIsRuleModalOpen] = useState(false);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [approvalFeedback, setApprovalFeedback] = useState<string | null>(null);
  const [driveFeedback, setDriveFeedback] = useState<DriveExportFeedback | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modal de Edição de Manutenção/Revisão (permite corrigir KM digitado errado, data, custo, etc.)
  const [editingMaint, setEditingMaint] = useState<Maintenance | null>(null);
  const [editForm, setEditForm] = useState({
    tipo_item: "",
    km_realizado: 0,
    data_realizada: "",
    valor_custo: 0,
    observacoes: "",
    syncVehicleKm: false,
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const openEditModal = (m: Maintenance) => {
    setEditingMaint(m);
    const parsedObs = parseDriveArchive(m.observacoes);
    setEditForm({
      tipo_item: m.tipo_item || "",
      km_realizado: Number(m.km_realizado) || 0,
      data_realizada: m.data_realizada || new Date().toISOString().split("T")[0],
      valor_custo: Number(m.valor_custo) || 0,
      observacoes: parsedObs.cleanText,
      syncVehicleKm: false,
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMaint || isSavingEdit) return;

    const newKm = Number(editForm.km_realizado);
    if (!Number.isFinite(newKm) || newKm < 0) return;

    setIsSavingEdit(true);
    try {
      await updateMaintenance(editingMaint.id, {
        tipo_item: editForm.tipo_item.trim() || editingMaint.tipo_item,
        km_realizado: newKm,
        data_realizada: editForm.data_realizada || editingMaint.data_realizada,
        valor_custo: Number(editForm.valor_custo) || 0,
        observacoes: preserveDriveArchiveTag(editingMaint.observacoes, editForm.observacoes),
      });

      if (editForm.syncVehicleKm) {
        await updateVehicle(editingMaint.vehicle_id, { km_atual: newKm });
      }

      setApprovalFeedback(
        `Revisão "${editForm.tipo_item.trim() || editingMaint.tipo_item}" atualizada com sucesso para ${formatKM(newKm)}!${
          editForm.syncVehicleKm ? " O KM atual do veículo também foi atualizado." : ""
        } Os alertas de próxima revisão foram recalculados automaticamente.`
      );
      setEditingMaint(null);
      setTimeout(() => setApprovalFeedback(null), 8000);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Solicitações pendentes de aprovação pelo Locador
  const pendingRequests = maintenances.filter((m) => m.status === "solicitado");

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await refreshDataFromCloud();
    } finally {
      setTimeout(() => setIsRefreshing(false), 600);
    }
  };

  const handleApproveMaintenance = async (m: typeof maintenances[0], action: "desconto" | "reembolso" | "aprovado") => {
    // Trava de segurança: impede aprovação duplicada ou simultânea
    if (processingId || m.status !== "solicitado") return;
    setProcessingId(m.id);

    try {
      if (action === "desconto") {
        // Encontra a próxima parcela pendente de envio do mesmo motorista/veículo para abater o valor
        const nextPayment = payments
          .filter((p) => p.vehicle_id === m.vehicle_id && p.status === "pendente_envio")
          .sort((a, b) => new Date(a.data_vencimento).getTime() - new Date(b.data_vencimento).getTime())[0];

        if (nextPayment) {
          const novoValor = Math.max(0, Number(nextPayment.valor) - Number(m.valor_custo));
          await updatePayment(nextPayment.id, {
            valor: novoValor,
            observacao_admin: `Desconto aplicado de R$ ${Number(m.valor_custo).toFixed(2)} ref. à manutenção (${m.tipo_item}). Valor original anterior abatido.`
          });
          setApprovalFeedback(
            `Manutenção aprovada! Valor de ${formatCurrency(m.valor_custo)} foi DESCONTADO da parcela com vencimento em ${formatDate(nextPayment.data_vencimento)} (Novo valor da parcela: ${formatCurrency(novoValor)}).`
          );
        } else {
          setApprovalFeedback(
            `Manutenção aprovada com desconto registrado. O locatário terá o abatimento de ${formatCurrency(m.valor_custo)} assim que a próxima semana for gerada.`
          );
        }
      } else if (action === "reembolso") {
        setApprovalFeedback(
          `Manutenção aprovada para REEMBOLSO! Favor realizar o envio do PIX no valor de ${formatCurrency(m.valor_custo)} diretamente para o motorista.`
        );
      } else {
        setApprovalFeedback(`Manutenção aprovada com sucesso!`);
      }

      await updateMaintenance(m.id, {
        status: "aprovado",
        valor_aprovado: m.valor_custo,
      });

      setTimeout(() => setApprovalFeedback(null), 8000);
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectMaintenance = async (m: typeof maintenances[0]) => {
    if (processingId || m.status !== "solicitado") return;
    setProcessingId(m.id);
    try {
      await updateMaintenance(m.id, { status: "recusado" });
      setApprovalFeedback(`Solicitação de manutenção ${m.tipo_item} foi recusada.`);
      setTimeout(() => setApprovalFeedback(null), 5000);
    } finally {
      setProcessingId(null);
    }
  };

  const handleDeleteMaintenance = async (m: typeof maintenances[0]) => {
    if (!window.confirm(`Deseja realmente EXCLUIR definitivamente a solicitação de manutenção de ${formatCurrency(m.valor_custo)} (${m.tipo_item})?`)) {
      return;
    }
    if (processingId) return;
    setProcessingId(m.id);
    try {
      await deleteMaintenance(m.id);
      setApprovalFeedback(`Solicitação de manutenção ${m.tipo_item} excluída com sucesso!`);
      setTimeout(() => setApprovalFeedback(null), 5000);
    } finally {
      setProcessingId(null);
    }
  };

  // Form Rule State
  const [ruleForm, setRuleForm] = useState({
    nome_item: "",
    intervalo_km: 10000,
    alerta_amarelo_km: 1000,
    alerta_vermelho_km: 500,
    ativo: true,
  });

  // Form Log Maintenance State
  const [logForm, setLogForm] = useState({
    vehicle_id: vehicles[0]?.id || "",
    tipo_item: maintenanceRules[0]?.nome_item || "Troca de Óleo e Filtro",
    km_realizado: vehicles[0]?.km_atual || 0,
    data_realizada: new Date().toISOString().split("T")[0],
    valor_custo: 0,
    foto_nota_url: "",
    foto_odometro_url: "",
    observacoes: "",
    status: "concluido" as const,
  });

  const handleOpenLogModal = () => {
    const defaultVeh = vehicles[0];
    setLogForm({
      vehicle_id: defaultVeh?.id || "",
      tipo_item: maintenanceRules[0]?.nome_item || "Troca de Óleo e Filtro",
      km_realizado: defaultVeh?.km_atual || 0,
      data_realizada: new Date().toISOString().split("T")[0],
      valor_custo: 0,
      foto_nota_url: "",
      foto_odometro_url: "",
      observacoes: "",
      status: "concluido",
    });
    setIsLogModalOpen(true);
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    addMaintenanceRule(ruleForm);
    setIsRuleModalOpen(false);
  };

  const handleCreateLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedVehicleId = logForm.vehicle_id || vehicles[0]?.id || "";
    if (!resolvedVehicleId) {
      alert("Nenhum veículo disponível para registrar a revisão.");
      return;
    }

    await addMaintenance({
      ...logForm,
      vehicle_id: resolvedVehicleId,
      km_realizado: Number(logForm.km_realizado) || 0,
      valor_custo: Number(logForm.valor_custo) || 0,
      categoria: "periodica",
      forma_pagamento_responsavel: "locador",
    });
    setIsLogModalOpen(false);
    setApprovalFeedback(
      `Revisão "${logForm.tipo_item}" de ${formatCurrency(logForm.valor_custo)} (${formatKM(logForm.km_realizado)}) registrada e computada no saldo!`
    );
    setTimeout(() => setApprovalFeedback(null), 6000);
    triggerBrowserNotification(
      "Seven Drive - Manutenção Registrada",
      `Manutenção de ${logForm.tipo_item} registrada com sucesso aos ${formatKM(logForm.km_realizado)}.`
    );
  };

  return (
    <div className="space-y-8">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-white tracking-tight">
              Manutenção Preventiva & Alertas de KM
            </h1>
            {activeAlerts.length > 0 && (
              <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 animate-pulse">
                {activeAlerts.length} alerta(s) ativo(s)
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Parametrização customizada de KM, monitoramento de revisões e alertas duplos (1.000 km e 500 km).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-zinc-200 border border-zinc-700 transition shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin text-blue-400" : "text-zinc-400"}`} />
            <span>{isRefreshing ? "Sincronizando..." : "Sincronizar Nuvem"}</span>
          </button>
          <button
            onClick={() => setIsRuleModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-bold text-xs border border-zinc-700 transition"
          >
            <Sliders className="w-4 h-4 text-blue-400" />
            <span>Parametrizar Regra de KM</span>
          </button>
          <button
            onClick={handleOpenLogModal}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-600/30 transition"
          >
            <Plus className="w-4 h-4" />
            <span>Lançar Revisão Realizada</span>
          </button>
        </div>
      </div>

      {/* Monitor de Saúde da Frota: Próximas Revisões por Veículo */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Wrench className="w-5 h-5 text-amber-500" />
          Proximidade de Revisões por Veículo
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {vehicles.map((veh) => {
            return (
              <div
                key={veh.id}
                className="bg-zinc-950/60 border border-zinc-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-white px-2 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-xs">
                    {formatPlate(veh.placa)}
                  </span>
                  <span className="text-xs font-mono font-bold text-emerald-400">
                    {formatKM(veh.km_atual)}
                  </span>
                </div>

                <div className="space-y-2 pt-1">
                  {maintenanceRules.map((rule) => {
                    const lastMaint = maintenances
                      .filter(
                        (m) =>
                          m.vehicle_id === veh.id &&
                          m.status !== "recusado" &&
                          m.tipo_item.toLowerCase().includes(rule.nome_item.toLowerCase())
                      )
                      .sort((a, b) => b.km_realizado - a.km_realizado)[0];

                    const kmBase = lastMaint ? lastMaint.km_realizado : veh.km_inicial;
                    const kmProxima = kmBase + rule.intervalo_km;
                    const kmRestante = kmProxima - veh.km_atual;

                    const isUrgent = kmRestante <= rule.alerta_vermelho_km;
                    const isWarning = !isUrgent && kmRestante <= rule.alerta_amarelo_km;

                    return (
                      <div
                        key={rule.id}
                        className={`p-2 rounded-lg text-xs border ${
                          isUrgent
                            ? "bg-red-950/30 border-red-500/60 text-red-200"
                            : isWarning
                            ? "bg-amber-950/30 border-amber-500/60 text-amber-200"
                            : "bg-zinc-900 border-zinc-800/80 text-zinc-300"
                        }`}
                      >
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-semibold">{rule.nome_item}</span>
                          <span
                            className={`font-mono font-bold ${
                              isUrgent ? "text-red-400" : isWarning ? "text-amber-400" : "text-zinc-400"
                            }`}
                          >
                            {kmRestante <= 0 ? "VENCIDA!" : `Faltam ${formatKM(kmRestante)}`}
                          </span>
                        </div>
                        <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isUrgent
                                ? "bg-red-500 animate-pulse"
                                : isWarning
                                ? "bg-amber-500"
                                : "bg-blue-500"
                            }`}
                            style={{
                              width: `${Math.min(
                                100,
                                Math.max(0, ((rule.intervalo_km - Math.max(0, kmRestante)) / rule.intervalo_km) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Feedback de Aprovação / Desconto */}
      {approvalFeedback && (
        <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-500/60 text-emerald-200 flex items-center gap-3 text-xs font-semibold animate-fade-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span>{approvalFeedback}</span>
        </div>
      )}

      {/* Feedback de Exportação para o Google Drive */}
      <DriveExportBanner feedback={driveFeedback} onClose={() => setDriveFeedback(null)} />

      {/* Solicitações de Manutenção do Motorista Pendentes de Aprovação */}
      {pendingRequests.length > 0 ? (
        <div className="bg-zinc-900 border-2 border-amber-500/60 rounded-2xl p-6 space-y-4 shadow-xl shadow-amber-950/20 animate-fade-in">
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
            <div>
              <h2 className="text-base font-black text-amber-400 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                Solicitações de Manutenção Aguardando Sua Aprovação ({pendingRequests.length})
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                O motorista cadastrou gastos de manutenção/reparos. Avalie os comprovantes e autorize o abatimento no aluguel ou reembolso.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pendingRequests.map((req) => {
              const veh = vehicles.find((v) => v.id === req.vehicle_id);
              const driver = profiles.find((p) => p.id === req.driver_id);
              const archive = parseDriveArchive(req.observacoes);

              return (
                <div key={req.id} className="bg-zinc-950 p-4 rounded-xl border border-zinc-800 space-y-3 text-xs">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="font-bold text-white text-sm block">{req.tipo_item}</span>
                      <span className="text-zinc-400 text-[11px]">
                        Motorista: <strong className="text-zinc-200">{driver?.full_name || "Motorista"}</strong> • Veículo: <strong className="text-zinc-200">{veh?.placa}</strong>
                      </span>
                    </div>
                    <span className="text-base font-black text-emerald-400">
                      {formatCurrency(req.valor_custo)}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                    <span>KM Informado: <strong className="text-zinc-200">{formatKM(req.km_realizado)}</strong></span>
                    <span>Tipo: <strong className="text-blue-400">{req.categoria === "corretiva" ? "Corretiva" : "Periódica"}</strong></span>
                  </div>

                  {req.forma_pagamento_responsavel && (
                    <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px]">
                      <span className="text-zinc-400">Opção do Motorista: </span>
                      <strong className="text-amber-300">
                        {req.forma_pagamento_responsavel === "desconto_aluguel"
                          ? "Desconto na próxima parcela de aluguel"
                          : req.forma_pagamento_responsavel === "reembolso"
                          ? "Solicitação de Reembolso direto"
                          : "Pago pelo Locador"}
                      </strong>
                    </div>
                  )}

                  {archive.cleanText && (
                    <p className="text-[11px] text-zinc-400 italic bg-zinc-900/50 p-2 rounded border border-zinc-800/60">
                      "{archive.cleanText}"
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {archive.archived ? (
                      <DriveArchivedBadge archive={archive} compact />
                    ) : (
                      <>
                        {req.foto_nota_url && (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomImage({
                                url: req.foto_nota_url!,
                                title: `Nota Fiscal - ${req.tipo_item} (${formatCurrency(req.valor_custo)})`,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-blue-400 font-semibold border border-zinc-700 text-[11px] flex items-center gap-1.5 transition"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Ver Nota Fiscal
                          </button>
                        )}
                        {req.foto_odometro_url && (
                          <button
                            type="button"
                            onClick={() =>
                              setZoomImage({
                                url: req.foto_odometro_url!,
                                title: `Odômetro - ${formatKM(req.km_realizado)}`,
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-400 font-semibold border border-zinc-700 text-[11px] flex items-center gap-1.5 transition"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Foto Odômetro
                          </button>
                        )}
                        <DriveExportAction
                          type="maintenance"
                          recordId={req.id}
                          label={`${req.tipo_item} (${formatDate(req.data_realizada)})`}
                          archive={archive}
                          onExported={refreshDataFromCloud}
                          onFeedback={setDriveFeedback}
                          compact
                        />
                      </>
                    )}
                  </div>

                  <div className="pt-2 border-t border-zinc-800 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={processingId === req.id}
                      onClick={() => handleApproveMaintenance(req, "desconto")}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-[11px] transition shadow-sm"
                    >
                      {processingId === req.id ? "Processando..." : "Aprovar com Desconto no Aluguel"}
                    </button>
                    <button
                      type="button"
                      disabled={processingId === req.id}
                      onClick={() => handleApproveMaintenance(req, "reembolso")}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-[11px] transition shadow-sm"
                    >
                      {processingId === req.id ? "Processando..." : "Aprovar Reembolso PIX"}
                    </button>
                    <button
                      type="button"
                      disabled={processingId === req.id}
                      onClick={() => handleRejectMaintenance(req)}
                      className="px-3 py-1.5 rounded-lg bg-red-950 hover:bg-red-900 disabled:opacity-50 text-red-400 font-bold text-[11px] border border-red-800/80 transition"
                    >
                      Recusar
                    </button>
                    <button
                      type="button"
                      disabled={processingId === req.id}
                      onClick={() => openEditModal(req)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-300 font-bold text-[11px] border border-zinc-700 transition flex items-center gap-1"
                      title="Corrigir KM ou dados antes de aprovar"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Corrigir KM / Editar
                    </button>
                    <button
                      type="button"
                      disabled={processingId === req.id}
                      onClick={() => handleDeleteMaintenance(req)}
                      className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-red-950 text-zinc-400 hover:text-red-400 font-bold text-[11px] border border-zinc-700 hover:border-red-800 transition flex items-center gap-1"
                      title="Excluir do sistema"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Excluir
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5 flex items-center justify-between text-xs text-zinc-400">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Nenhuma solicitação de manutenção pendente de aprovação no momento.</span>
          </div>
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold border border-zinc-700"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>Atualizar</span>
          </button>
        </div>
      )}

      {/* Regras Parametrizadas Cadastradas */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Sliders className="w-5 h-5 text-blue-400" />
          Regras de Manutenção Parametrizadas
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400 uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-3 px-4">Item de Manutenção</th>
                <th className="py-3 px-4">Intervalo Definido</th>
                <th className="py-3 px-4">Alerta Amarelo (Atenção)</th>
                <th className="py-3 px-4">Alerta Vermelho (Urgência)</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
              {maintenanceRules.map((rule) => (
                <tr key={rule.id} className="hover:bg-zinc-800/40 transition">
                  <td className="py-3 px-4 font-bold text-white">{rule.nome_item}</td>
                  <td className="py-3 px-4 font-mono font-bold text-blue-400">
                    A cada {rule.intervalo_km.toLocaleString("pt-BR")} km
                  </td>
                  <td className="py-3 px-4 font-mono text-amber-400">
                    Faltando {rule.alerta_amarelo_km.toLocaleString("pt-BR")} km
                  </td>
                  <td className="py-3 px-4 font-mono text-red-400 font-bold">
                    Faltando {rule.alerta_vermelho_km.toLocaleString("pt-BR")} km
                  </td>
                  <td className="py-3 px-4">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      Ativa
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Histórico de Manutenções Realizadas e Evidências */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-bold text-white flex items-center gap-2">
          <Clock className="w-5 h-5 text-emerald-400" />
          Histórico de Revisões & Evidências
        </h2>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400 uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-3 px-4">Veículo</th>
                <th className="py-3 px-4">Item Revisado</th>
                <th className="py-3 px-4">KM Realizado</th>
                <th className="py-3 px-4">Data</th>
                <th className="py-3 px-4">Custo</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Evidências (Nota + Odômetro)</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-300">
              {[...maintenances]
                .sort((a, b) => {
                  const dateDiff = new Date(b.data_realizada).getTime() - new Date(a.data_realizada).getTime();
                  if (dateDiff !== 0) return dateDiff;
                  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
                })
                .map((m) => {
                const veh = vehicles.find((v) => v.id === m.vehicle_id);
                const archive = parseDriveArchive(m.observacoes);

                return (
                  <tr key={m.id} className="hover:bg-zinc-800/40 transition">
                    <td className="py-3 px-4 font-mono font-bold text-white">
                      {veh?.placa} ({veh?.modelo})
                    </td>
                    <td className="py-3 px-4 font-semibold text-zinc-200">{m.tipo_item}</td>
                    <td className="py-3 px-4 font-mono text-zinc-300">
                      <div className="flex items-center gap-1.5">
                        <span>{formatKM(m.km_realizado)}</span>
                        <button
                          type="button"
                          onClick={() => openEditModal(m)}
                          className="p-1 rounded bg-zinc-800 hover:bg-blue-600/30 text-zinc-400 hover:text-blue-400 border border-zinc-700/80 transition"
                          title="Corrigir KM desta revisão"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-zinc-400">{formatDate(m.data_realizada)}</td>
                    <td className="py-3 px-4 font-bold text-red-400">{formatCurrency(m.valor_custo)}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          m.status === "aprovado" || m.status === "concluido"
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : m.status === "recusado"
                            ? "bg-red-500/10 text-red-400 border-red-500/30"
                            : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                        }`}
                      >
                        {m.status === "aprovado"
                          ? "Aprovado"
                          : m.status === "concluido"
                          ? "Concluído"
                          : m.status === "recusado"
                          ? "Recusado"
                          : "Em Análise"}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {archive.archived ? (
                        <DriveArchivedBadge archive={archive} compact />
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {m.foto_nota_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomImage({
                                  url: m.foto_nota_url!,
                                  title: `Nota Fiscal - ${m.tipo_item} (${formatCurrency(m.valor_custo)})`,
                                })
                              }
                              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-blue-400 text-[11px] border border-zinc-700 flex items-center gap-1 transition"
                            >
                              <Eye className="w-3 h-3" />
                              Ver Nota Fiscal
                            </button>
                          )}
                          {m.foto_odometro_url && (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomImage({
                                  url: m.foto_odometro_url!,
                                  title: `Odômetro - ${formatKM(m.km_realizado)}`,
                                })
                              }
                              className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-amber-400 text-[11px] border border-zinc-700 flex items-center gap-1 transition"
                            >
                              <Eye className="w-3 h-3" />
                              Foto Odômetro
                            </button>
                          )}
                          <DriveExportAction
                            type="maintenance"
                            recordId={m.id}
                            label={`${m.tipo_item} (${formatDate(m.data_realizada)})`}
                            archive={archive}
                            onExported={refreshDataFromCloud}
                            onFeedback={setDriveFeedback}
                            compact
                          />
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(m)}
                          className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-400 border border-blue-500/30 text-[11px] font-bold flex items-center gap-1 transition"
                          title="Editar KM e dados da revisão"
                        >
                          <Pencil className="w-3 h-3" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteMaintenance(m)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-red-950 text-zinc-400 hover:text-red-400 border border-zinc-700 hover:border-red-800 transition"
                          title="Excluir revisão"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Parametrizar Regra */}
      {isRuleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <h3 className="text-base font-bold text-white">Parametrizar Nova Regra de KM</h3>
              <button
                onClick={() => setIsRuleModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateRule} className="space-y-4 text-xs">
              <div>
                <label className="block text-zinc-300 font-semibold mb-1">Nome do Item:</label>
                <input
                  type="text"
                  placeholder="Ex: Correia Dentada, Amortecedores, etc."
                  value={ruleForm.nome_item}
                  onChange={(e) => setRuleForm({ ...ruleForm, nome_item: e.target.value })}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                  required
                />
              </div>

              <div>
                <label className="block text-zinc-300 font-semibold mb-1">Intervalo de KM:</label>
                <input
                  type="number"
                  placeholder="Ex: 50000"
                  value={ruleForm.intervalo_km}
                  onChange={(e) => setRuleForm({ ...ruleForm, intervalo_km: Number(e.target.value) })}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-amber-400 font-semibold mb-1">Alerta Atenção (KM):</label>
                  <input
                    type="number"
                    value={ruleForm.alerta_amarelo_km}
                    onChange={(e) => setRuleForm({ ...ruleForm, alerta_amarelo_km: Number(e.target.value) })}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                    required
                  />
                  <span className="text-[10px] text-zinc-500">Padrão: 1.000 km</span>
                </div>

                <div>
                  <label className="block text-red-400 font-semibold mb-1">Alerta Urgente (KM):</label>
                  <input
                    type="number"
                    value={ruleForm.alerta_vermelho_km}
                    onChange={(e) => setRuleForm({ ...ruleForm, alerta_vermelho_km: Number(e.target.value) })}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                    required
                  />
                  <span className="text-[10px] text-zinc-500">Padrão: 500 km</span>
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsRuleModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold"
                >
                  Salvar Regra
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Lançar Manutenção Realizada */}
      {isLogModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <h3 className="text-base font-bold text-white">Lançar Manutenção Realizada</h3>
              <button
                onClick={() => setIsLogModalOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateLog} className="space-y-4 text-xs">
              <div>
                <label className="block text-zinc-300 font-semibold mb-1">Veículo:</label>
                <select
                  value={logForm.vehicle_id}
                  onChange={(e) => setLogForm({ ...logForm, vehicle_id: e.target.value })}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.placa} ({v.modelo}) - Atual: {formatKM(v.km_atual)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-zinc-300 font-semibold mb-1">Item Revisado:</label>
                <input
                  type="text"
                  value={logForm.tipo_item}
                  onChange={(e) => setLogForm({ ...logForm, tipo_item: e.target.value })}
                  className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-300 font-semibold mb-1">KM Realizado:</label>
                  <input
                    type="number"
                    value={logForm.km_realizado}
                    onChange={(e) => setLogForm({ ...logForm, km_realizado: Number(e.target.value) })}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white font-mono"
                    required
                  />
                </div>

                <div>
                  <label className="block text-zinc-300 font-semibold mb-1">Valor Custo (R$):</label>
                  <input
                    type="number"
                    step="0.01"
                    value={logForm.valor_custo}
                    onChange={(e) => setLogForm({ ...logForm, valor_custo: parseFloat(e.target.value) })}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                    required
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-800 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsLogModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold"
                >
                  Salvar Manutenção
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Editar Manutenção / Corrigir Quilometragem */}
      {editingMaint && (() => {
        const editVeh = vehicles.find((v) => v.id === editingMaint.vehicle_id);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <div className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Pencil className="w-4 h-4 text-blue-400" />
                    Editar Revisão / Corrigir KM
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    {editVeh?.placa} ({editVeh?.modelo}) • KM Atual do Veículo: <strong className="text-emerald-400 font-mono">{formatKM(editVeh?.km_atual)}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingMaint(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {(() => {
                const editArchive = parseDriveArchive(editingMaint.observacoes);
                if (editArchive.archived) {
                  return <DriveArchivedBadge archive={editArchive} compact />;
                }
                if (!editingMaint.foto_odometro_url) return null;
                return (
                  <button
                    type="button"
                    onClick={() =>
                      setZoomImage({
                        url: editingMaint.foto_odometro_url!,
                        title: `Foto do Odômetro - ${editingMaint.tipo_item} (${formatDate(editingMaint.data_realizada)})`,
                      })
                    }
                    className="w-full py-2 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-bold flex items-center justify-center gap-2 transition"
                  >
                    <Eye className="w-4 h-4" />
                    Conferir Foto do Odômetro desta Revisão
                  </button>
                );
              })()}

              <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
                <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-500/40 space-y-1.5">
                  <label className="block text-blue-300 font-bold">
                    KM Realizado na Revisão (Corrigir Quilometragem):
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editForm.km_realizado}
                    onChange={(e) => setEditForm({ ...editForm, km_realizado: Number(e.target.value) })}
                    className="w-full bg-zinc-950 border border-blue-500/50 focus:border-blue-400 rounded-lg p-2.5 text-white font-mono text-sm font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                    required
                  />
                  <p className="text-[10px] text-zinc-400">
                    Ao corrigir o KM, o cálculo da próxima revisão preventiva e os alertas de KM são recalculados automaticamente.
                  </p>
                </div>

                <div>
                  <label className="block text-zinc-300 font-semibold mb-1">Item Revisado:</label>
                  <input
                    type="text"
                    value={editForm.tipo_item}
                    onChange={(e) => setEditForm({ ...editForm, tipo_item: e.target.value })}
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-zinc-300 font-semibold mb-1">Data Realizada:</label>
                    <input
                      type="date"
                      value={editForm.data_realizada}
                      onChange={(e) => setEditForm({ ...editForm, data_realizada: e.target.value })}
                      className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-zinc-300 font-semibold mb-1">Valor Custo (R$):</label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={editForm.valor_custo}
                      onChange={(e) => setEditForm({ ...editForm, valor_custo: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-zinc-300 font-semibold mb-1">Observações:</label>
                  <textarea
                    rows={2}
                    value={editForm.observacoes}
                    onChange={(e) => setEditForm({ ...editForm, observacoes: e.target.value })}
                    placeholder="Observações opcionais..."
                    className="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-2 text-white"
                  />
                </div>

                <label className="flex items-start gap-2.5 p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editForm.syncVehicleKm}
                    onChange={(e) => setEditForm({ ...editForm, syncVehicleKm: e.target.checked })}
                    className="mt-0.5 rounded border-zinc-600 bg-zinc-800 text-blue-500 focus:ring-blue-500"
                  />
                  <span className="text-[11px] text-zinc-300 leading-snug">
                    Atualizar também o <strong className="text-white">KM atual do veículo</strong> ({formatKM(editVeh?.km_atual)}) para <strong className="text-emerald-400 font-mono">{formatKM(editForm.km_realizado)}</strong>
                  </span>
                </label>

                <div className="pt-3 border-t border-zinc-800 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingMaint(null)}
                    className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 font-semibold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSavingEdit ? "Salvando..." : "Salvar Alterações"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL DE ZOOM DE IMAGEM (NOTA FISCAL / ODÔMETRO) */}
      {zoomImage && (
        <div className="fixed inset-0 z-[60] bg-black/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-2xl max-w-5xl w-full h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            {/* Barra superior do modal com controles de Zoom */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4 border-b border-zinc-800 bg-zinc-950">
              <span className="text-xs font-bold text-white flex items-center gap-2 truncate max-w-[200px] sm:max-w-md">
                <ZoomIn className="w-4 h-4 text-blue-400 shrink-0" />
                {zoomImage.title}
              </span>

              {/* Controles de Zoom In, Zoom Out e Reset */}
              <div className="flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setZoomScale((prev) => Math.max(0.5, prev - 0.25))}
                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                  title="Diminuir zoom (-)"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-mono font-bold text-blue-400 min-w-[45px] text-center">
                  {Math.round(zoomScale * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomScale((prev) => Math.min(3.5, prev + 0.25))}
                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                  title="Aumentar zoom (+)"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomScale(1)}
                  className="px-2 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white text-[11px] font-semibold flex items-center gap-1 transition"
                  title="Redefinir tamanho normal"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">100%</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setZoomImage(null);
                  setZoomScale(1);
                }}
                className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition"
                title="Fechar (ESC)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Área de visualização rolável com suporte a zoom */}
            <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-black/70 cursor-grab active:cursor-grabbing select-none">
              <div
                style={{
                  transform: `scale(${zoomScale})`,
                  transformOrigin: "center center",
                  transition: "transform 0.15s ease-out",
                }}
                className="max-w-full max-h-full flex items-center justify-center"
              >
                <img
                  src={zoomImage.url}
                  alt={zoomImage.title}
                  draggable={false}
                  className="max-h-[75vh] w-auto object-contain rounded-lg shadow-2xl"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
