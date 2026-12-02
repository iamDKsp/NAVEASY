import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clipboard,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Maximize2,
  Monitor,
  MousePointer2,
  Power,
  RefreshCw,
  RotateCw,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_REMOTE_RELAY_URL,
  normalizeRelayHttpUrl,
  parseRemoteWebLink,
} from '@shared/remoteConfig';
import type {
  RemoteComboId,
  RemoteConfigUpdateInput,
  RemoteStateSnapshot,
} from '@shared/types';
import type {
  RelayConnectionStatus,
  RemoteFallbackFrame,
  RemoteViewerSession,
} from '../hooks/useRemoteAccess';

export interface RemoteAccessModalProps {
  remoteState: RemoteStateSnapshot;
  relayStatus: RelayConnectionStatus;
  relayError: string | null;
  viewerError: string | null;
  onClearViewerError: () => void;
  onReconnectRelay?: () => void;
  onClose: () => void;
  onUpdateConfig: (
    patch: RemoteConfigUpdateInput,
  ) => Promise<RemoteStateSnapshot | null>;
  onSavePeer: (input: {
    deviceId: string;
    label: string;
    relayUrl?: string;
  }) => Promise<void>;
  onRemovePeer: (peerId: string) => Promise<void>;
  onToggleLocalRelay: () => Promise<void>;
  onKickAllSessions: () => void;
  onConnectToPeer: (params: {
    deviceId: string;
    password: string;
    relayUrl: string;
  }) => Promise<boolean>;
}

export const RemoteAccessModal: React.FC<RemoteAccessModalProps> = ({
  remoteState,
  relayStatus,
  relayError,
  viewerError,
  onClearViewerError,
  onReconnectRelay,
  onClose,
  onUpdateConfig,
  onSavePeer,
  onRemovePeer,
  onToggleLocalRelay,
  onKickAllSessions,
  onConnectToPeer,
}) => {
  const [tab, setTab] = useState<'host' | 'connect'>('host');
  const [deviceName, setDeviceName] = useState(remoteState.deviceName);
  const [relayUrl, setRelayUrl] = useState(remoteState.relayUrl);
  const [newPassword, setNewPassword] = useState('');
  const [savingHost, setSavingHost] = useState(false);
  const [hostFeedback, setHostFeedback] = useState<string | null>(null);
  const [hostErr, setHostErr] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'id' | 'link' | null>(null);

  // Connect tab state
  const [targetId, setTargetId] = useState('');
  const [targetLabel, setTargetLabel] = useState('');
  const [targetPassword, setTargetPassword] = useState('');
  const [targetRelayUrl, setTargetRelayUrl] = useState(
    remoteState.relayUrl || remoteState.localRelayUrl || '',
  );
  const targetRelayManualRef = useRef(false);
  const [saveFavorite, setSaveFavorite] = useState(true);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    setDeviceName(remoteState.deviceName);
  }, [remoteState.deviceName]);

  useEffect(() => {
    setRelayUrl(remoteState.relayUrl);
  }, [remoteState.relayUrl]);

  useEffect(() => {
    if (!targetRelayManualRef.current) {
      setTargetRelayUrl(
        remoteState.relayUrl || remoteState.localRelayUrl || '',
      );
    }
  }, [remoteState.relayUrl, remoteState.localRelayUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const effectiveRelay = remoteState.relayUrl || remoteState.localRelayUrl || '';
  const quickWebLink = effectiveRelay
    ? `${effectiveRelay.replace(/\/+$/, '')}/?id=${remoteState.deviceId}`
    : '';

  const copyText = (text: string, key: 'id' | 'link') => {
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleSaveHostConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setHostErr(null);
    setHostFeedback(null);
    if (newPassword && newPassword.length < 6) {
      setHostErr('A senha pessoal deve ter pelo menos 6 caracteres.');
      return;
    }
    const cleanHostRelay = relayUrl.trim()
      ? normalizeRelayHttpUrl(relayUrl) || relayUrl.trim()
      : '';
    setSavingHost(true);
    try {
      const updated = await onUpdateConfig({
        deviceName: deviceName.trim() || remoteState.deviceName,
        relayUrl: cleanHostRelay,
        ...(newPassword ? { password: newPassword } : {}),
        ...(newPassword && !remoteState.hostEnabled ? { hostEnabled: true } : {}),
      });
      if (updated) {
        setRelayUrl(updated.relayUrl);
        setNewPassword('');
        setHostFeedback(
          newPassword
            ? 'Senha pessoal salva e Acesso Remoto ativado!'
            : 'Configurações de Acesso Remoto salvas.',
        );
      }
    } finally {
      setSavingHost(false);
    }
  };

  const handleToggleHostEnabled = async () => {
    setHostErr(null);
    setHostFeedback(null);
    if (!remoteState.hostEnabled && !remoteState.hasPassword) {
      if (newPassword.length >= 6) {
        const cleanHostRelay = relayUrl.trim()
          ? normalizeRelayHttpUrl(relayUrl) || relayUrl.trim()
          : '';
        await onUpdateConfig({
          password: newPassword,
          relayUrl: cleanHostRelay,
          hostEnabled: true,
        });
        setNewPassword('');
        setHostFeedback('Senha salva e Acesso Remoto ativado!');
        return;
      }
      setHostErr(
        'Defina uma senha pessoal (mínimo 6 caracteres) abaixo antes de ativar.',
      );
      return;
    }
    await onUpdateConfig({ hostEnabled: !remoteState.hostEnabled });
  };

  const handleTargetIdChange = (rawValue: string) => {
    const parsed = parseRemoteWebLink(rawValue);
    if (parsed) {
      setTargetRelayUrl(parsed.relayUrl);
      targetRelayManualRef.current = true;
      if (parsed.deviceId) {
        setTargetId(parsed.deviceId);
        return;
      }
    }
    setTargetId(rawValue);
  };

  const handleTargetRelayChange = (rawValue: string) => {
    targetRelayManualRef.current = true;
    const parsed = parseRemoteWebLink(rawValue);
    if (parsed && parsed.deviceId) {
      setTargetRelayUrl(parsed.relayUrl);
      if (!targetId.trim()) {
        setTargetId(parsed.deviceId);
      }
      return;
    }
    setTargetRelayUrl(rawValue);
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onClearViewerError();

    const idLink = parseRemoteWebLink(targetId);
    const relayLink = parseRemoteWebLink(targetRelayUrl);
    const resolvedId = (
      idLink?.deviceId ||
      (!idLink ? targetId : '') ||
      relayLink?.deviceId ||
      ''
    ).trim();
    const resolvedRelay =
      normalizeRelayHttpUrl(
        idLink?.relayUrl || relayLink?.relayUrl || targetRelayUrl,
      ) || targetRelayUrl.trim();

    if (resolvedId && resolvedId !== targetId) {
      setTargetId(resolvedId);
    }
    if (resolvedRelay && resolvedRelay !== targetRelayUrl) {
      setTargetRelayUrl(resolvedRelay);
    }

    setConnecting(true);
    try {
      const ok = await onConnectToPeer({
        deviceId: resolvedId || targetId,
        password: targetPassword,
        relayUrl: resolvedRelay,
      });
      if (ok) {
        if (saveFavorite) {
          await onSavePeer({
            deviceId: resolvedId || targetId,
            label: targetLabel.trim() || resolvedId || targetId,
            relayUrl: resolvedRelay || undefined,
          });
        }
        onClose();
      }
    } finally {
      setConnecting(false);
    }
  };

  const statusBadge = !remoteState.hostEnabled
    ? {
        label: 'Desativado',
        cls: 'border-line bg-canvas text-ink-muted',
        dot: 'bg-ink-subtle',
      }
    : relayStatus === 'online'
      ? {
          label: 'Online · pronto para conexão direta',
          cls: 'border-ok-border bg-ok-bg text-ok',
          dot: 'bg-ok',
        }
      : relayStatus === 'connecting'
        ? {
            label: 'Conectando ao relay...',
            cls: 'border-warn-border bg-warn-bg text-warn',
            dot: 'bg-warn',
          }
        : {
            label: 'Offline / erro no relay',
            cls: 'border-err-border bg-err-bg text-err',
            dot: 'bg-err',
          };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-remote-modal="true"
        className="surface-modal flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-line-strong bg-surface"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h3 className="font-brand text-sm font-bold tracking-tight text-ink">
              NavEasy Remote — Controle do PC Inteiro
            </h3>
            <p className="mt-0.5 text-xs text-ink-muted">
              Acesso direto sem supervisão (ID fixo + senha pessoal, criptografia
              WebRTC).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
            title="Fechar (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Tabs */}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-canvas p-1">
            <button
              type="button"
              data-remote-tab="host"
              onClick={() => setTab('host')}
              className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                tab === 'host'
                  ? 'surface-card border border-line bg-surface text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              Este PC (Anfitrião)
            </button>
            <button
              type="button"
              data-remote-tab="connect"
              onClick={() => setTab('connect')}
              className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                tab === 'connect'
                  ? 'surface-card border border-line bg-surface text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Conectar a outro PC
            </button>
          </div>

          {tab === 'host' ? (
            <div className="space-y-4">
              {/* Device ID & Status Banner */}
              <div className="rounded-xl border border-line bg-canvas p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      ID deste computador
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span
                        data-remote-device-id="true"
                        className="font-mono text-xl font-semibold tracking-wider text-ink"
                      >
                        {remoteState.formattedDeviceId}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(remoteState.deviceId, 'id')}
                        className="flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-[10px] font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
                        title="Copiar ID"
                      >
                        {copiedKey === 'id' ? (
                          <>
                            <Check className="h-3 w-3 text-ok" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copiar
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateConfig({ regenerateDeviceId: true })
                        }
                        className="rounded-md p-1 text-ink-subtle transition hover:bg-elevated hover:text-ink"
                        title="Gerar novo ID aleatório"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusBadge.cls}`}
                  >
                    <span className={`h-2 w-2 rounded-full ${statusBadge.dot}`} />
                    {statusBadge.label}
                  </span>
                </div>

                {/* Unattended Host Toggle */}
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Permitir acesso remoto sem aprovação na tela
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      Basta digitar seu ID e sua senha pessoal de outro PC ou
                      celular.
                    </div>
                  </div>
                  <button
                    type="button"
                    data-remote-host-toggle="true"
                    onClick={() => void handleToggleHostEnabled()}
                    className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                      remoteState.hostEnabled ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full transition-transform ${
                        remoteState.hostEnabled
                          ? 'translate-x-4 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </button>
                </div>

                {/* Independent 2nd Mouse Cursor Toggle */}
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
                  <div className="flex items-start gap-2">
                    <MousePointer2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-text" />
                    <div>
                      <div className="text-xs font-medium text-ink">
                        Mouse independente (2º cursor sem roubar o seu)
                      </div>
                      <div className="text-[11px] text-ink-muted">
                        No Desktop exibe um 2º cursor dedicado sem puxar o seu; ou
                        troque para &ldquo;⚡ Navegador Paralelo&rdquo; para 2º
                        mouse + teclado 100% isolados.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-remote-cursor-toggle="true"
                    onClick={() =>
                      void onUpdateConfig({
                        independentCursor: !remoteState.independentCursor,
                      })
                    }
                    className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                      remoteState.independentCursor
                        ? 'bg-accent'
                        : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full transition-transform ${
                        remoteState.independentCursor
                          ? 'translate-x-4 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </button>
                </div>

                {/* Active incoming session warning */}
                {remoteState.activeSessionsCount > 0 && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
                    <span className="font-medium">
                      {remoteState.activeSessionsCount}{' '}
                      {remoteState.activeSessionsCount === 1
                        ? 'sessão remota ativa controlando este PC'
                        : 'sessões remotas ativas'}
                    </span>
                    <button
                      type="button"
                      onClick={onKickAllSessions}
                      className="flex items-center gap-1 rounded-md border border-err-border bg-err-bg px-2.5 py-1 text-[11px] font-semibold text-err transition hover:opacity-90"
                    >
                      <Power className="h-3 w-3" />
                      Encerrar
                    </button>
                  </div>
                )}

                {/* Quick web link for phone / another browser */}
                {quickWebLink && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-accent-text" />
                      <div className="min-w-0">
                        <div className="text-[10px] font-medium text-ink-muted">
                          Link rápido (abrir no celular ou outro navegador)
                        </div>
                        <div className="truncate font-mono text-[11px] text-ink">
                          {quickWebLink}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(quickWebLink, 'link')}
                      className="shrink-0 rounded-md bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent-text transition hover:bg-accent hover:text-accent-fg"
                    >
                      {copiedKey === 'link' ? 'Copiado!' : 'Copiar link'}
                    </button>
                  </div>
                )}
              </div>

              {/* Password & Relay Configuration Form */}
              <form onSubmit={handleSaveHostConfig} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary">
                      <span>Senha pessoal de acesso</span>
                      {remoteState.hasPassword && (
                        <span className="flex items-center gap-1 text-[10px] text-ok">
                          <ShieldCheck className="h-3 w-3" />
                          Configurada
                        </span>
                      )}
                    </span>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-muted" />
                      <input
                        type="password"
                        data-remote-password-input="true"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={
                          remoteState.hasPassword
                            ? 'Nova senha (opcional)'
                            : 'Crie sua senha (mín. 6)'
                        }
                        className="w-full rounded-lg border border-line bg-canvas py-2 pl-8 pr-3 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                      />
                    </div>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      Nome deste PC
                    </span>
                    <input
                      type="text"
                      value={deviceName}
                      onChange={(e) => setDeviceName(e.target.value)}
                      maxLength={48}
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary">
                    <span className="flex items-center gap-1.5">
                      <Server className="h-3 w-3 text-ink-muted" />
                      Servidor de sinalização (Railway / Internet)
                    </span>
                    <button
                      type="button"
                      onClick={() => void onToggleLocalRelay()}
                      className="flex items-center gap-1 text-[10px] font-medium text-accent-text hover:underline"
                    >
                      <Wifi className="h-3 w-3" />
                      {remoteState.localRelayUrl
                        ? `Parar LAN (${remoteState.localRelayUrl})`
                        : 'Usar servidor local (Wi-Fi/LAN)'}
                    </button>
                  </span>
                  <input
                    type="text"
                    value={relayUrl}
                    onChange={(e) => setRelayUrl(e.target.value)}
                    placeholder={DEFAULT_REMOTE_RELAY_URL}
                    spellCheck={false}
                    className="w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                  />
                </label>

                {(hostErr || relayError) && (
                  <div className="flex items-start justify-between gap-2 rounded-lg border border-err-border bg-err-bg px-3 py-2 text-xs text-err">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{hostErr || relayError}</span>
                    </div>
                    {!hostErr && relayStatus === 'error' && onReconnectRelay && (
                      <button
                        type="button"
                        onClick={onReconnectRelay}
                        className="shrink-0 rounded-md border border-err-border bg-canvas px-2 py-1 text-[10px] font-semibold text-err transition hover:bg-surface"
                      >
                        Reconectar
                      </button>
                    )}
                  </div>
                )}

                {hostFeedback && (
                  <div className="flex items-center gap-2 rounded-lg border border-ok-border bg-ok-bg px-3 py-2 text-xs text-ok">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>{hostFeedback}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="submit"
                    data-remote-save-config="true"
                    disabled={savingHost}
                    className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-50"
                  >
                    {savingHost ? 'Salvando...' : 'Salvar configurações'}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Saved PCs */}
              {remoteState.savedPeers.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Computadores salvos
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {remoteState.savedPeers.map((peer) => (
                      <div
                        key={peer.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setTargetId(peer.deviceId);
                            setTargetLabel(peer.label);
                            if (peer.relayUrl) {
                              setTargetRelayUrl(peer.relayUrl);
                              targetRelayManualRef.current = true;
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-medium text-ink">
                            {peer.label}
                          </div>
                          <div className="font-mono text-[10px] text-ink-muted">
                            {peer.deviceId}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onRemovePeer(peer.id)}
                          className="rounded p-1 text-ink-subtle transition hover:bg-err-bg hover:text-err"
                          title="Remover favorito"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Connect Form */}
              <form onSubmit={handleConnectSubmit} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      ID do PC remoto (ou link web)
                    </span>
                    <input
                      type="text"
                      value={targetId}
                      onChange={(e) => handleTargetIdChange(e.target.value)}
                      placeholder="842 917 305 ou cole o link"
                      required
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      Senha pessoal
                    </span>
                    <input
                      type="password"
                      value={targetPassword}
                      onChange={(e) => setTargetPassword(e.target.value)}
                      placeholder="Senha do PC remoto"
                      required
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      Apelido (opcional)
                    </span>
                    <input
                      type="text"
                      value={targetLabel}
                      onChange={(e) => setTargetLabel(e.target.value)}
                      placeholder="Ex: PC Escritório"
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      Servidor Relay
                    </span>
                    <input
                      type="text"
                      value={targetRelayUrl}
                      onChange={(e) => handleTargetRelayChange(e.target.value)}
                      placeholder={DEFAULT_REMOTE_RELAY_URL}
                      spellCheck={false}
                      required
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={saveFavorite}
                    onChange={(e) => setSaveFavorite(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-accent"
                  />
                  <span>Salvar este PC na lista rápida</span>
                </label>

                {viewerError && (
                  <div className="flex items-start gap-2 rounded-lg border border-err-border bg-err-bg px-3 py-2 text-xs text-err">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{viewerError}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-line px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={connecting}
                    className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-50"
                  >
                    {connecting ? 'Conectando...' : 'Controlar PC'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Full-Screen Remote Desktop Viewer Overlay (Controller Mode inside NavEasy)
// ============================================================================

export interface RemoteViewerOverlayProps {
  session: RemoteViewerSession;
  onDisconnect: () => void;
  onSendControl: (payload: Record<string, unknown>) => void;
  onSendCombo: (combo: RemoteComboId) => void;
  onVideoReady?: () => void;
  registerFallbackFrameHandler?: (
    handler: ((frame: RemoteFallbackFrame) => void) | null,
  ) => void;
}

export const RemoteViewerOverlay: React.FC<RemoteViewerOverlayProps> = ({
  session,
  onDisconnect,
  onSendControl,
  onSendCombo,
  onVideoReady,
  registerFallbackFrameHandler,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvasDecodingRef = useRef(false);
  const lastMoveRef = useRef(0);
  const [clipDrawerOpen, setClipDrawerOpen] = useState(false);
  const [clipText, setClipText] = useState('');
  const [parallelUrlInput, setParallelUrlInput] = useState(
    session.parallelUrl || '',
  );

  const isParallelMode = session.activeSourceId.startsWith('parallel:');
  const isRelayTransport = session.transport === 'relay';

  useEffect(() => {
    setParallelUrlInput(session.parallelUrl || '');
  }, [session.parallelUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (v && session.stream) {
      if (v.srcObject !== session.stream) {
        v.srcObject = session.stream;
      }
      void v.play().catch(() => {});
      stageRef.current?.focus();
    }
  }, [session.stream, isRelayTransport]);

  useEffect(() => {
    if (!registerFallbackFrameHandler) return;
    registerFallbackFrameHandler((frame) => {
      const canvas = canvasRef.current;
      if (!canvas || canvasDecodingRef.current) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvasDecodingRef.current = true;
      const img = new Image();
      img.onload = () => {
        if (canvas.width !== frame.w || canvas.height !== frame.h) {
          canvas.width = frame.w;
          canvas.height = frame.h;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvasDecodingRef.current = false;
      };
      img.onerror = () => {
        canvasDecodingRef.current = false;
      };
      img.src = `data:image/jpeg;base64,${frame.jpeg}`;
    });
    return () => {
      registerFallbackFrameHandler(null);
    };
  }, [registerFallbackFrameHandler]);

  const mapPointer = (clientX: number, clientY: number) => {
    const targetEl = isRelayTransport ? canvasRef.current : videoRef.current;
    if (!targetEl) return null;
    const rect = targetEl.getBoundingClientRect();
    const vw = isRelayTransport
      ? (canvasRef.current?.width || rect.width)
      : (videoRef.current?.videoWidth || rect.width);
    const vh = isRelayTransport
      ? (canvasRef.current?.height || rect.height)
      : (videoRef.current?.videoHeight || rect.height);
    if (!vw || !vh || !rect.width || !rect.height) return null;

    const videoAspect = vw / vh;
    const boxAspect = rect.width / rect.height;
    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;
    if (boxAspect > videoAspect) {
      renderW = rect.height * videoAspect;
      offsetX = (rect.width - renderW) / 2;
    } else {
      renderH = rect.width / videoAspect;
      offsetY = (rect.height - renderH) / 2;
    }
    const nx = (clientX - rect.left - offsetX) / renderW;
    const ny = (clientY - rect.top - offsetY) / renderH;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
  };

  const handleVideoFrameReady = () => {
    const v = videoRef.current;
    if (v && v.videoWidth > 0 && v.videoHeight > 0) {
      onVideoReady?.();
    }
  };

  return (
    <div
      ref={containerRef}
      data-remote-viewer="true"
      className="fixed inset-0 z-50 flex flex-col bg-canvas"
    >
      {/* Clean Viewer Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 text-xs select-none">
        <div className="flex items-center gap-2 overflow-hidden">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2 py-1 font-medium text-ink">
            <span
              className={`h-2 w-2 rounded-full ${
                session.status === 'connected' ? 'bg-ok' : 'bg-warn'
              }`}
            />
            <span className="truncate">{session.hostName}</span>
            <span
              className={`rounded px-1 py-[1px] font-mono text-[9px] font-semibold uppercase ${
                isRelayTransport
                  ? 'bg-accent-soft text-accent-text'
                  : 'bg-ok-bg text-ok'
              }`}
              title={
                isRelayTransport
                  ? 'Transmitindo via Relay WSS automático (compatível com qualquer rede/4G/firewall)'
                  : 'Transmitindo via WebRTC P2P direto'
              }
            >
              {isRelayTransport ? 'Relay' : 'P2P'}
            </span>
          </span>

          {session.displays.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                value={session.activeSourceId}
                onChange={(e) => {
                  onSendControl({ t: 'display', sourceId: e.target.value });
                  stageRef.current?.focus();
                }}
                className="h-7 max-w-[260px] rounded-md border border-line bg-canvas px-2 text-[11px] text-ink focus:border-accent focus:outline-none"
                title="Alternar entre Monitor Desktop ou Modo Paralelo (2º Mouse + Teclado independentes)"
              >
                {session.displays.map((d) => (
                  <option key={d.sourceId} value={d.sourceId}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onSendControl({ t: 'refresh-displays' })}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary transition hover:bg-elevated hover:text-ink"
                title="Atualizar lista de monitores, abas e apps abertos"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </div>
          )}

          {isParallelMode ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent-text">
              <Zap className="h-3 w-3" />
              Modo Paralelo · Zero interferência
            </span>
          ) : (
            <button
              type="button"
              onClick={() => {
                onSendControl({
                  t: 'cursor-mode',
                  independent: !session.independentCursor,
                });
                stageRef.current?.focus();
              }}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                session.independentCursor
                  ? 'border-accent-border bg-accent-soft text-accent-text'
                  : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
              title={
                session.independentCursor
                  ? '2º Mouse Independente ativo (não puxa o cursor do anfitrião). Clique para alternar.'
                  : 'Mouse Direto (controla o cursor do Windows). Clique para ativar 2º Mouse Independente.'
              }
            >
              <MousePointer2 className="h-3 w-3" />
              {session.independentCursor ? '2º Mouse Ativo' : 'Mouse Direto'}
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {(
            [
              ['win', 'Win'],
              ['ctrl+c', 'Ctrl+C'],
              ['ctrl+v', 'Ctrl+V'],
              ['alt+tab', 'Alt+Tab'],
            ] as Array<[RemoteComboId, string]>
          ).map(([combo, label]) => (
            <button
              key={combo}
              type="button"
              onClick={() => {
                onSendCombo(combo);
                stageRef.current?.focus();
              }}
              className="rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
            >
              {label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => setClipDrawerOpen((p) => !p)}
            className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              clipDrawerOpen
                ? 'border-accent-border bg-accent-soft text-accent-text'
                : 'border-line bg-canvas text-ink-secondary hover:bg-elevated hover:text-ink'
            }`}
            title="Enviar texto ou área de transferência"
          >
            <Clipboard className="h-3 w-3" />
            Texto / Ctrl+V
          </button>

          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) {
                void containerRef.current?.requestFullscreen?.().catch(() => {});
              } else {
                void document.exitFullscreen?.().catch(() => {});
              }
            }}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary transition hover:bg-elevated hover:text-ink"
            title="Tela cheia"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onDisconnect}
            className="flex items-center gap-1 rounded-md border border-err-border bg-err-bg px-2.5 py-1 text-[11px] font-semibold text-err transition hover:opacity-90"
          >
            <Power className="h-3 w-3" />
            Encerrar
          </button>
        </div>
      </div>

      {/* Parallel Browser Mini Address Bar (Zero-Interference 2nd Browser) */}
      {isParallelMode && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!parallelUrlInput.trim()) return;
            onSendControl({ t: 'nav', action: 'url', url: parallelUrlInput.trim() });
            stageRef.current?.focus();
          }}
          className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line bg-canvas px-3 text-xs"
        >
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'back' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Voltar"
          >
            <ArrowLeft className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'forward' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Avançar"
          >
            <ArrowRight className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onSendControl({ t: 'nav', action: 'reload' })}
            className="flex h-6 w-6 items-center justify-center rounded border border-line bg-surface text-ink-secondary hover:bg-elevated hover:text-ink"
            title="Recarregar"
          >
            <RotateCw className="h-3 w-3" />
          </button>
          <input
            type="text"
            value={parallelUrlInput}
            onChange={(e) => setParallelUrlInput(e.target.value)}
            placeholder="Digite um endereço ou pesquisa para navegar em 2º plano sem atrapalhar o PC..."
            className="h-6 flex-1 rounded-md border border-line bg-surface px-2.5 font-mono text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            className="h-6 rounded-md bg-accent px-2.5 text-[11px] font-medium text-accent-fg hover:bg-accent-hover"
          >
            Ir
          </button>
        </form>
      )}

      {/* Live Video Stage */}
      <div
        ref={stageRef}
        tabIndex={0}
        onKeyDown={(e) => {
          if (document.activeElement?.tagName === 'INPUT') {
            return;
          }
          e.preventDefault();
          onSendControl({ t: 'kd', code: e.code, key: e.key });
        }}
        onKeyUp={(e) => {
          if (document.activeElement?.tagName === 'INPUT') {
            return;
          }
          e.preventDefault();
          onSendControl({ t: 'ku', code: e.code, key: e.key });
        }}
        className="relative flex min-h-0 flex-1 items-center justify-center bg-black outline-none"
      >
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          onLoadedMetadata={() => {
            void videoRef.current?.play().catch(() => {});
            handleVideoFrameReady();
          }}
          onLoadedData={handleVideoFrameReady}
          onPlaying={handleVideoFrameReady}
          onResize={handleVideoFrameReady}
          onContextMenu={(e) => e.preventDefault()}
          onMouseMove={(e) => {
            const now = performance.now();
            if (now - lastMoveRef.current < 16) return;
            lastMoveRef.current = now;
            const pt = mapPointer(e.clientX, e.clientY);
            if (pt) onSendControl({ t: 'mm', x: pt.x, y: pt.y });
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            stageRef.current?.focus();
            const pt = mapPointer(e.clientX, e.clientY);
            if (pt) {
              onSendControl({ t: 'mm', x: pt.x, y: pt.y });
              onSendControl({ t: 'md', b: e.button, x: pt.x, y: pt.y });
            }
          }}
          onMouseUp={(e) => {
            const pt = mapPointer(e.clientX, e.clientY);
            onSendControl({
              t: 'mu',
              b: e.button,
              ...(pt ? { x: pt.x, y: pt.y } : {}),
            });
          }}
          onWheel={(e) => {
            onSendControl({
              t: 'wh',
              dx: Math.round(e.deltaX),
              dy: Math.round(e.deltaY),
            });
          }}
          className={`h-full w-full select-none object-contain ${
            !isRelayTransport && session.stream
              ? 'block'
              : 'pointer-events-none absolute inset-0 opacity-0'
          }`}
        />

        <canvas
          ref={canvasRef}
          onContextMenu={(e) => e.preventDefault()}
          onMouseMove={(e) => {
            const now = performance.now();
            if (now - lastMoveRef.current < 16) return;
            lastMoveRef.current = now;
            const pt = mapPointer(e.clientX, e.clientY);
            if (pt) onSendControl({ t: 'mm', x: pt.x, y: pt.y });
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            stageRef.current?.focus();
            const pt = mapPointer(e.clientX, e.clientY);
            if (pt) {
              onSendControl({ t: 'mm', x: pt.x, y: pt.y });
              onSendControl({ t: 'md', b: e.button, x: pt.x, y: pt.y });
            }
          }}
          onMouseUp={(e) => {
            const pt = mapPointer(e.clientX, e.clientY);
            onSendControl({
              t: 'mu',
              b: e.button,
              ...(pt ? { x: pt.x, y: pt.y } : {}),
            });
          }}
          onWheel={(e) => {
            onSendControl({
              t: 'wh',
              dx: Math.round(e.deltaX),
              dy: Math.round(e.deltaY),
            });
          }}
          className={`h-full w-full select-none object-contain ${
            isRelayTransport ? 'block' : 'hidden'
          }`}
        />

        {(session.status !== 'connected' || Boolean(session.statusMessage)) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/70">
            <div className="rounded-xl border border-line bg-surface/95 px-4 py-3 text-center text-xs text-ink shadow-xl">
              <div className="font-medium">
                {session.statusMessage ||
                  (session.status === 'authenticating'
                    ? 'Autenticando senha pessoal...'
                    : 'Conectando à tela remota...')}
              </div>
              <div className="mt-1 text-[11px] text-ink-muted">
                Se a rede bloquear P2P direto, o modo Relay automático assume em
                alguns segundos.
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Optional Text / Clipboard Bar */}
      {clipDrawerOpen && (
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-surface px-3 py-2">
          <input
            type="text"
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
            placeholder="Digite texto com acentos ou cole aqui para enviar ao PC remoto..."
            className="flex-1 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (!clipText) return;
              onSendControl({ t: 'txt', s: clipText });
              setClipText('');
              stageRef.current?.focus();
            }}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-fg hover:bg-accent-hover"
          >
            Digitar no PC
          </button>
          <button
            type="button"
            onClick={() => {
              if (!clipText) return;
              onSendControl({ t: 'clip-set', s: clipText });
              setClipText('');
              stageRef.current?.focus();
            }}
            className="rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-elevated hover:text-ink"
          >
            Enviar p/ Ctrl+V
          </button>
        </div>
      )}
    </div>
  );
};
