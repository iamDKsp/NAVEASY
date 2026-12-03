import React, { useState } from "react";
import { Lock } from "lucide-react";

interface AuthGateModalProps {
  open: boolean;
  onLogin: (password: string) => Promise<{ ok: boolean; error?: string }>;
}

export function AuthGateModal({ open, onLogin }: AuthGateModalProps) {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || loading) return;
    setLoading(true);
    setError(null);
    const res = await onLogin(password);
    setLoading(false);
    if (!res.ok) setError(res.error || "Senha inválida.");
  };

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 100,
        background: "rgba(4, 4, 8, 0.85)",
        backdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <form
        onSubmit={submit}
        className="glass-panel"
        style={{
          width: "min(360px, 100%)",
          borderRadius: 18,
          padding: 20,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Lock size={16} />
          <span className="font-brand" style={{ fontSize: 14, fontWeight: 800, color: "var(--hud-text)" }}>
            TELTECH TOWER · ACESSO RESTRITO
          </span>
        </div>
        <div style={{ fontSize: 12, color: "var(--hud-text-muted)" }}>
          Digite a senha configurada em <code>TOWER_UI_PASSWORD</code> para conectar ao Hub e à estação local.
        </div>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Senha de acesso"
          autoFocus
          style={{
            padding: "9px 11px",
            borderRadius: 9,
            border: "1px solid var(--hud-border)",
            background: "var(--hud-subcard-bg)",
            color: "var(--hud-text)",
            fontSize: 13,
            outline: "none",
          }}
        />
        {error && <div style={{ fontSize: 11, color: "#ef4444" }}>{error}</div>}
        <button
          type="submit"
          disabled={loading}
          className="teltech-cta-primary font-brand"
          style={{ padding: "9px 14px", borderRadius: 10, fontSize: 12, fontWeight: 800 }}
        >
          {loading ? "Validando..." : "Entrar na Torre"}
        </button>
      </form>
    </div>
  );
}
