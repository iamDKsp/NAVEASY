import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  FolderCheck,
  FolderOpen,
  Plug,
  Save,
  Terminal,
  X,
} from "lucide-react";
import type { TowerHookInstallResult, TowerRuntimeConfig } from "@shared/types";
import type {
  BridgeConnectionStatus,
  FloorProjectMapping,
  PathValidationItem,
  TowerProjectsConfig,
} from "../engine/liveTypes";

interface ProjectsConfigModalProps {
  open: boolean;
  projects: TowerProjectsConfig | null;
  bridge: BridgeConnectionStatus;
  hubBaseUrl?: string;
  runtimeConfig?: TowerRuntimeConfig | null;
  onInstallHooks?: () => Promise<TowerHookInstallResult | null>;
  onUninstallHooks?: () => Promise<TowerHookInstallResult | null>;
  onClose: () => void;
  onSave: (next: TowerProjectsConfig) => Promise<boolean>;
  onValidatePaths: (paths: string[]) => Promise<PathValidationItem[]>;
}

export function ProjectsConfigModal({
  open,
  projects,
  bridge,
  hubBaseUrl,
  runtimeConfig,
  onInstallHooks,
  onUninstallHooks,
  onClose,
  onSave,
  onValidatePaths,
}: ProjectsConfigModalProps) {
  const [draftFloors, setDraftFloors] = useState<FloorProjectMapping[]>([]);
  const [machineName, setMachineName] = useState("TELTECH-LOCAL-PC");
  const [saving, setSaving] = useState(false);
  const [validating, setValidating] = useState(false);
  const [hookBusy, setHookBusy] = useState(false);
  const [pathStatusMap, setPathStatusMap] = useState<Record<string, PathValidationItem>>({});
  const [savedNotice, setSavedNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (open && projects) {
      setDraftFloors(
        projects.floors.map((f) => ({
          ...f,
          workspacePaths: [...(f.workspacePaths || [])],
          keywords: [...(f.keywords || [])],
        }))
      );
      setMachineName(projects.machineName || "TELTECH-LOCAL-PC");
      setSavedNotice(null);
      setPathStatusMap({});
    }
  }, [open, projects]);

  if (!open) return null;

  const updatePathText = (floorIndex: number, raw: string) => {
    const paths = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    setDraftFloors((prev) =>
      prev.map((f) => (f.floorIndex === floorIndex ? { ...f, workspacePaths: paths } : f))
    );
  };

  const updateProjectId = (floorIndex: number, value: string) => {
    setDraftFloors((prev) =>
      prev.map((f) => (f.floorIndex === floorIndex ? { ...f, projectId: value.trim() } : f))
    );
  };

  const updateKeywordsText = (floorIndex: number, raw: string) => {
    const keywords = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    setDraftFloors((prev) =>
      prev.map((f) => (f.floorIndex === floorIndex ? { ...f, keywords } : f))
    );
  };

  const updateDefaultRole = (floorIndex: number, value: string) => {
    setDraftFloors((prev) =>
      prev.map((f) => (f.floorIndex === floorIndex ? { ...f, defaultRole: value } : f))
    );
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleValidatePaths = async () => {
    const allPaths = Array.from(new Set(draftFloors.flatMap((f) => f.workspacePaths).filter(Boolean)));
    if (allPaths.length === 0) {
      setSavedNotice({ ok: false, text: "Nenhuma pasta preenchida para validar." });
      return;
    }
    setValidating(true);
    setSavedNotice(null);
    const items = await onValidatePaths(allPaths);
    setValidating(false);
    if (items.length === 0) {
      setSavedNotice({ ok: false, text: "Estação local offline — não foi possível validar as pastas." });
      return;
    }
    const nextMap: Record<string, PathValidationItem> = {};
    let missing = 0;
    for (const item of items) {
      nextMap[item.path] = item;
      if (!item.exists || !item.isDirectory) missing++;
    }
    setPathStatusMap(nextMap);
    setSavedNotice(
      missing === 0
        ? { ok: true, text: `Todas as ${items.length} pasta(s) existem no PC!` }
        : { ok: false, text: `${missing} de ${items.length} pasta(s) não encontrada(s) no PC.` }
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(null);
    const ok = await onSave({
      version: projects?.version ?? 1,
      machineName: machineName.trim() || "TELTECH-LOCAL-PC",
      floors: draftFloors,
    });
    setSaving(false);
    setSavedNotice(
      ok
        ? { ok: true, text: "Salvo em tower.projects.json e sincronizado com as estações!" }
        : { ok: false, text: "Falha ao salvar (verifique se o Hub está rodando)." }
    );
  };

  const cap = bridge.capabilities;
  const hooksInstalled = cap.hooksInstalled || Boolean(runtimeConfig?.hooksInstalled);
  const pythonSdkAvailable = cap.pythonSdk || Boolean(runtimeConfig?.pythonSdkAvailable);
  const connectedMachines = bridge.connectedMachines ?? [];

  const handleToggleHooks = async () => {
    if (hookBusy) return;
    const action = hooksInstalled ? onUninstallHooks : onInstallHooks;
    if (!action) return;
    setHookBusy(true);
    setSavedNotice(null);
    try {
      const res = await action();
      if (res?.ok) {
        setSavedNotice({
          ok: true,
          text: res.installed
            ? "Hooks globais do Antigravity instalados com sucesso!"
            : "Hooks do Antigravity removidos.",
        });
      } else {
        setSavedNotice({
          ok: false,
          text: res?.error || "Não foi possível alterar os Hooks do Antigravity.",
        });
      }
    } catch {
      setSavedNotice({ ok: false, text: "Erro ao comunicar com o processo principal." });
    } finally {
      setHookBusy(false);
    }
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 80,
        background: "rgba(0, 0, 0, 0.62)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(780px, 100%)",
          maxHeight: "90%",
          borderRadius: 18,
          padding: 18,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <FolderOpen size={18} />
            <div>
              <div className="font-brand" style={{ fontSize: 14, fontWeight: 800, color: "var(--hud-text)" }}>
                PROJETOS POR ANDAR &amp; SINCRONIZAÇÃO ANTIGRAVITY
              </div>
              <div style={{ fontSize: 11, color: "var(--hud-text-muted)" }}>
                1 pasta de projeto = 1 andar · cada conversa aberta na pasta vira 1 funcionário ao vivo
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="glass-btn"
            style={{ padding: "6px 8px", borderRadius: 9, display: "flex" }}
            title="Fechar (ESC)"
          >
            <X size={15} />
          </button>
        </div>

        {/* Bridge & Multi-PC Antigravity Diagnostics */}
        <div
          className="teltech-card"
          style={{
            borderRadius: 12,
            padding: 11,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div
            className="font-mono-code"
            style={{
              fontSize: 10,
              color: "var(--hud-text-muted)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Plug size={12} /> DIAGNÓSTICO DA PONTE LOCAL ({bridge.machineName})
              {hubBaseUrl ? ` · ${hubBaseUrl}` : ""}
            </span>
            {(onInstallHooks || onUninstallHooks) && (
              <button
                type="button"
                onClick={handleToggleHooks}
                disabled={hookBusy}
                className={`glass-btn font-mono-code ${hooksInstalled ? "active" : ""}`}
                style={{
                  padding: "3px 9px",
                  borderRadius: 7,
                  fontSize: 10,
                  fontWeight: 700,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  opacity: hookBusy ? 0.6 : 1,
                }}
                title={
                  hooksInstalled
                    ? "Hooks globais do Antigravity ativos (clique para desinstalar)"
                    : "Instalar Hooks globais do Antigravity em ~/.gemini/config/hooks.json"
                }
              >
                {hookBusy
                  ? "Aplicando..."
                  : hooksInstalled
                  ? "● Hooks Ativos"
                  : "Instalar Hooks"}
              </button>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[
              { label: "Hub WS", ok: bridge.hubConnected },
              {
                label:
                  connectedMachines.length > 1
                    ? `Local Bridges (${connectedMachines.length} PCs)`
                    : "Local Bridge (PC)",
                ok: bridge.bridgeOnline,
              },
              { label: "Hooks Globais", ok: hooksInstalled },
              { label: "ConversationService", ok: cap.conversationService },
              { label: "Python SDK", ok: pythonSdkAvailable },
            ].map((item) => (
              <span
                key={item.label}
                className="font-mono-code"
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: item.ok ? "rgba(16, 185, 129, 0.14)" : "rgba(245, 158, 11, 0.12)",
                  border: `1px solid ${item.ok ? "rgba(16, 185, 129, 0.45)" : "rgba(245, 158, 11, 0.35)"}`,
                  color: item.ok ? "#10b981" : "#f59e0b",
                }}
              >
                {item.ok ? "●" : "○"} {item.label}
              </span>
            ))}
          </div>

          {connectedMachines.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {connectedMachines.map((m) => (
                <span
                  key={m.machineId}
                  className="font-mono-code"
                  style={{
                    fontSize: 9.5,
                    padding: "2px 7px",
                    borderRadius: 7,
                    background: "var(--hud-subcard-bg)",
                    border: "1px solid var(--hud-border-subtle)",
                    color: "var(--hud-text-secondary)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Cpu size={10} color="#10b981" /> {m.machineName}
                  {m.capabilities.pythonSdk ? " · SDK" : ""}
                  {m.capabilities.hooksInstalled ? " · Hooks" : ""}
                </span>
              ))}
            </div>
          )}

          {(!hooksInstalled || !pythonSdkAvailable) && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 6,
                paddingTop: 6,
                borderTop: "1px solid var(--hud-border-subtle)",
                fontSize: 11,
                color: "var(--hud-text-secondary)",
              }}
            >
              {!hooksInstalled && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>
                    <Terminal size={11} style={{ display: "inline", marginRight: 5 }} />
                    {onInstallHooks
                      ? "Ative a captura automática das conversas do Antigravity com 1 clique:"
                      : "Para capturar conversas do Antigravity automaticamente, rode 1x:"}
                  </span>
                  {onInstallHooks ? (
                    <button
                      type="button"
                      onClick={handleToggleHooks}
                      disabled={hookBusy}
                      className="teltech-cta-primary font-mono-code"
                      style={{ padding: "3px 9px", borderRadius: 7, fontSize: 10, fontWeight: 700 }}
                    >
                      {hookBusy ? "Instalando..." : "Instalar Hooks"}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleCopy("hooks", "npm run hooks:install")}
                      className="glass-btn font-mono-code"
                      style={{ padding: "3px 8px", borderRadius: 7, fontSize: 10, display: "flex", alignItems: "center", gap: 5 }}
                    >
                      {copiedKey === "hooks" ? <Check size={11} /> : <Copy size={11} />}
                      npm run hooks:install
                    </button>
                  )}
                </div>
              )}
              {!pythonSdkAvailable && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>
                    <Terminal size={11} style={{ display: "inline", marginRight: 5 }} />
                    Para disparar comandos direto pela Torre (e depois pelo Railway):
                  </span>
                  <button
                    onClick={() => handleCopy("sdk", "pip install google-antigravity")}
                    className="glass-btn font-mono-code"
                    style={{ padding: "3px 8px", borderRadius: 7, fontSize: 10, display: "flex", alignItems: "center", gap: 5 }}
                  >
                    {copiedKey === "sdk" ? <Check size={11} /> : <Copy size={11} />}
                    pip install google-antigravity
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Editable Floor -> Workspace Path + Keywords + Role Rows */}
        <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 8, paddingRight: 2 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <label className="font-mono-code" style={{ fontSize: 10, color: "var(--hud-text-muted)", minWidth: 115 }}>
              NOME DA ESTAÇÃO
            </label>
            <input
              type="text"
              value={machineName}
              onChange={(e) => setMachineName(e.target.value)}
              placeholder="Ex: PC-TARCISIO"
              style={{
                flex: 1,
                padding: "6px 10px",
                borderRadius: 8,
                border: "1px solid var(--hud-border)",
                background: "var(--hud-subcard-bg)",
                color: "var(--hud-text)",
                fontSize: 12,
                outline: "none",
              }}
            />
            <button
              onClick={handleValidatePaths}
              disabled={validating || !bridge.bridgeOnline}
              className="glass-btn font-mono-code"
              title="Verificar no PC conectado se as pastas configuradas existem"
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                fontSize: 10.5,
                fontWeight: 700,
                display: "flex",
                alignItems: "center",
                gap: 5,
                opacity: validating || !bridge.bridgeOnline ? 0.55 : 1,
              }}
            >
              <FolderCheck size={13} /> {validating ? "Validando..." : "Validar Pastas"}
            </button>
          </div>

          {draftFloors.map((floor) => (
            <div
              key={floor.floorIndex}
              className="teltech-card"
              style={{
                borderRadius: 12,
                padding: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "145px 1fr 165px",
                  gap: 8,
                  alignItems: "start",
                }}
              >
                <div>
                  <div className="font-mono-code" style={{ fontSize: 10, color: "var(--hud-text-muted)" }}>
                    ANDAR {floor.code}
                  </div>
                  <div className="font-brand" style={{ fontSize: 12.5, fontWeight: 700, color: "var(--hud-text)" }}>
                    {floor.shortName}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--hud-text-subtle)", marginTop: 2 }}>
                    {floor.workspacePaths.length > 0
                      ? `${floor.workspacePaths.length} pasta(s) vinculada(s)`
                      : "Sem pasta (usa palavras-chave)"}
                  </div>
                </div>

                <div>
                  <label className="font-mono-code" style={{ fontSize: 9, color: "var(--hud-text-muted)", display: "block", marginBottom: 3 }}>
                    PASTA(S) DO PROJETO (1 por linha)
                  </label>
                  <textarea
                    rows={2}
                    value={floor.workspacePaths.join("\n")}
                    onChange={(e) => updatePathText(floor.floorIndex, e.target.value)}
                    placeholder={`Ex: E:\\projetos\\${floor.shortName.toLowerCase().replace(/\s+/g, "-")}`}
                    className="font-mono-code"
                    style={{
                      width: "100%",
                      resize: "vertical",
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid var(--hud-border)",
                      background: "var(--hud-subcard-bg)",
                      color: "var(--hud-text)",
                      fontSize: 11,
                      outline: "none",
                    }}
                  />
                  {floor.workspacePaths.some((p) => pathStatusMap[p]) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 4 }}>
                      {floor.workspacePaths.map((p) => {
                        const st = pathStatusMap[p];
                        if (!st) return null;
                        const ok = st.exists && st.isDirectory;
                        return (
                          <div
                            key={p}
                            className="font-mono-code"
                            style={{
                              fontSize: 9.5,
                              color: ok ? "#10b981" : "#ef4444",
                              display: "flex",
                              alignItems: "center",
                              gap: 4,
                            }}
                          >
                            {ok ? <CheckCircle2 size={10} /> : <AlertCircle size={10} />}
                            {ok ? "OK:" : "Não encontrada:"} {p}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <label className="font-mono-code" style={{ fontSize: 9, color: "var(--hud-text-muted)", display: "block", marginBottom: 3 }}>
                    PROJECT ID (opcional)
                  </label>
                  <input
                    type="text"
                    value={floor.projectId || ""}
                    onChange={(e) => updateProjectId(floor.floorIndex, e.target.value)}
                    placeholder="UUID Antigravity"
                    className="font-mono-code"
                    style={{
                      width: "100%",
                      padding: "6px 8px",
                      borderRadius: 8,
                      border: "1px solid var(--hud-border)",
                      background: "var(--hud-subcard-bg)",
                      color: "var(--hud-text)",
                      fontSize: 11,
                      outline: "none",
                    }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 220px", gap: 8 }}>
                <div>
                  <label className="font-mono-code" style={{ fontSize: 9, color: "var(--hud-text-muted)", display: "block", marginBottom: 3 }}>
                    PALAVRAS-CHAVE FALLBACK (separadas por vírgula)
                  </label>
                  <input
                    type="text"
                    value={(floor.keywords || []).join(", ")}
                    onChange={(e) => updateKeywordsText(floor.floorIndex, e.target.value)}
                    placeholder="ex: pratic, pet, banho, tosa"
                    className="font-mono-code"
                    style={{
                      width: "100%",
                      padding: "5px 8px",
                      borderRadius: 7,
                      border: "1px solid var(--hud-border-subtle)",
                      background: "var(--hud-subcard-bg)",
                      color: "var(--hud-text-secondary)",
                      fontSize: 10.5,
                      outline: "none",
                    }}
                  />
                </div>

                <div>
                  <label className="font-mono-code" style={{ fontSize: 9, color: "var(--hud-text-muted)", display: "block", marginBottom: 3 }}>
                    PAPEL PADRÃO DO FUNCIONÁRIO
                  </label>
                  <input
                    type="text"
                    value={floor.defaultRole || ""}
                    onChange={(e) => updateDefaultRole(floor.floorIndex, e.target.value)}
                    placeholder={`Agente ${floor.shortName}`}
                    style={{
                      width: "100%",
                      padding: "5px 8px",
                      borderRadius: 7,
                      border: "1px solid var(--hud-border-subtle)",
                      background: "var(--hud-subcard-bg)",
                      color: "var(--hud-text-secondary)",
                      fontSize: 10.5,
                      outline: "none",
                    }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingTop: 8,
            borderTop: "1px solid var(--hud-border-subtle)",
          }}
        >
          <span
            className="font-mono-code"
            style={{
              fontSize: 11,
              color: savedNotice ? (savedNotice.ok ? "#10b981" : "#ef4444") : "transparent",
            }}
          >
            {savedNotice?.text || ""}
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={onClose} className="glass-btn" style={{ padding: "8px 14px", borderRadius: 10, fontSize: 12 }}>
              Fechar
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="teltech-cta-primary font-brand"
              style={{
                padding: "8px 16px",
                borderRadius: 10,
                fontSize: 12,
                fontWeight: 800,
                display: "flex",
                alignItems: "center",
                gap: 6,
                opacity: saving ? 0.65 : 1,
              }}
            >
              <Save size={13} /> {saving ? "Salvando..." : "Salvar Mapeamento"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
