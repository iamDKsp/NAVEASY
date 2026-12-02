import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Hand,
  KeyRound,
  Link2,
  Monitor,
  MousePointer2,
  Power,
  RefreshCw,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Star,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  DEFAULT_REMOTE_RELAY_URL,
  normalizeRelayHttpUrl,
  parseRemoteWebLink,
} from '@shared/remoteConfig';
import type {
  RemoteAccessMode,
  RemoteConfigUpdateInput,
  RemoteSessionPermissions,
  RemoteStateSnapshot,
} from '@shared/types';
import type { RelayConnectionStatus } from '../hooks/useRemoteAccess';
import { formatSessionDuration } from '../utils/remoteHelpers';

export {
  RemoteViewerOverlay,
  type RemoteViewerOverlayProps,
} from './RemoteViewerOverlay';

const PERM_LABELS: Array<{
  key: keyof RemoteSessionPermissions;
  label: string;
}> = [
  { key: 'controlInput', label: 'Mouse/Teclado' },
  { key: 'clipboard', label: 'Clipboard' },
  { key: 'fileTransfer', label: 'Arquivos' },
  { key: 'audio', label: 'Áudio' },
  { key: 'systemActions', label: 'Sistema' },
  { key: 'privacyScreen', label: 'Privacidade' },
  { key: 'blockHostInput', label: 'Bloquear Local' },
];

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
    favorite?: boolean;
    group?: string;
    notes?: string;
  }) => Promise<void>;
  onRemovePeer: (peerId: string) => Promise<void>;
  onToggleFavoritePeer: (peerId: string) => Promise<void>;
  onToggleLocalRelay: () => Promise<void>;
  onKickAllSessions: () => void;
  onConnectToPeer: (params: {
    deviceId: string;
    password?: string;
    relayUrl: string;
    requestInteractive?: boolean;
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
  onToggleFavoritePeer,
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

  // Connect & Address Book state
  const [bookFilter, setBookFilter] = useState<'all' | 'favorites' | 'recent'>(
    'all',
  );
  const [bookSearch, setBookSearch] = useState('');
  const [targetId, setTargetId] = useState('');
  const [targetLabel, setTargetLabel] = useState('');
  const [targetGroup, setTargetGroup] = useState('');
  const [targetPassword, setTargetPassword] = useState('');
  const [targetRelayUrl, setTargetRelayUrl] = useState(
    remoteState.relayUrl || remoteState.localRelayUrl || '',
  );
  const targetRelayManualRef = useRef(false);
  const [saveFavorite, setSaveFavorite] = useState(true);
  const [connectingMode, setConnectingMode] = useState<
    'password' | 'interactive' | null
  >(null);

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
    const allowsInteractive =
      remoteState.accessMode === 'interactive' ||
      remoteState.accessMode === 'both';

    if (!remoteState.hostEnabled && !remoteState.hasPassword && !allowsInteractive) {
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
        'Defina uma senha pessoal (mínimo 6 caracteres) ou mude o modo de acesso para "Aprovação na tela".',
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

  const triggerConnect = async (mode: 'password' | 'interactive') => {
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

    setConnectingMode(mode);
    try {
      const ok = await onConnectToPeer({
        deviceId: resolvedId || targetId,
        password: mode === 'password' ? targetPassword : '',
        relayUrl: resolvedRelay,
        requestInteractive: mode === 'interactive',
      });
      if (ok) {
        if (saveFavorite) {
          await onSavePeer({
            deviceId: resolvedId || targetId,
            label: targetLabel.trim() || resolvedId || targetId,
            relayUrl: resolvedRelay || undefined,
            ...(targetGroup.trim() ? { group: targetGroup.trim() } : {}),
          });
        }
        onClose();
      }
    } finally {
      setConnectingMode(null);
    }
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await triggerConnect(targetPassword.trim() ? 'password' : 'interactive');
  };

  const filteredPeers = useMemo(() => {
    const q = bookSearch.trim().toLowerCase();
    return [...remoteState.savedPeers]
      .filter((p) => {
        if (bookFilter === 'favorites' && !p.favorite) return false;
        if (!q) return true;
        return (
          p.label.toLowerCase().includes(q) ||
          p.deviceId.toLowerCase().includes(q) ||
          (p.group || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (Boolean(a.favorite) !== Boolean(b.favorite)) {
          return a.favorite ? -1 : 1;
        }
        return (b.lastConnectedAt ?? b.createdAt) - (a.lastConnectedAt ?? a.createdAt);
      });
  }, [bookFilter, bookSearch, remoteState.savedPeers]);

  const filteredRecent = useMemo(() => {
    const q = bookSearch.trim().toLowerCase();
    return (remoteState.recentSessions ?? []).filter((r) => {
      if (!q) return true;
      return (
        r.label.toLowerCase().includes(q) ||
        r.deviceId.toLowerCase().includes(q)
      );
    });
  }, [bookSearch, remoteState.recentSessions]);

  const statusBadge = !remoteState.hostEnabled
    ? {
        label: 'Desativado',
        cls: 'border-line bg-canvas text-ink-muted',
        dot: 'bg-ink-subtle',
      }
    : relayStatus === 'online'
      ? {
          label: 'Online · pronto para conexão',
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
        className="surface-modal flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line-strong bg-surface"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h3 className="font-brand text-sm font-bold tracking-tight text-ink">
              NavEasy Remote — Acesso Remoto Completo
            </h3>
            <p className="mt-0.5 text-xs text-ink-muted">
              Controle total com WebRTC HD, arquivos, chat, quadro branco, modo
              privacidade, aprovação na tela e modo paralelo.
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
        <div className="space-y-4 overflow-y-auto px-5 py-4">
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
              Conectar &amp; Catálogo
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

                {/* Host Enable Toggle */}
                <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Ativar recebimento de conexões remotas neste PC
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      Permite conectar a partir de outro NavEasy ou navegador.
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

                {/* AnyDesk Access Mode Selector */}
                <div className="mt-3 border-t border-line pt-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-ink">
                    <Shield className="h-3.5 w-3.5 text-accent-text" />
                    Modo de Autenticação
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        [
                          'unattended',
                          'Somente Senha',
                          'Acesso direto sem supervisão',
                        ],
                        [
                          'both',
                          'Senha ou Aceitar',
                          'Aceita senha OU aprovação na tela',
                        ],
                        [
                          'interactive',
                          'Sempre Aceitar',
                          'Sempre mostra Aceitar / Recusar',
                        ],
                      ] as Array<[RemoteAccessMode, string, string]>
                    ).map(([mode, title, desc]) => {
                      const active = remoteState.accessMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            void onUpdateConfig({ accessMode: mode })
                          }
                          className={`rounded-lg border p-2 text-left transition ${
                            active
                              ? 'border-accent-border bg-accent-soft'
                              : 'border-line bg-surface hover:bg-elevated'
                          }`}
                        >
                          <div
                            className={`text-[11px] font-semibold ${
                              active ? 'text-accent-text' : 'text-ink'
                            }`}
                          >
                            {title}
                          </div>
                          <div className="mt-0.5 text-[10px] leading-snug text-ink-muted">
                            {desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Default Session Permissions Profile */}
                <div className="mt-3 border-t border-line pt-3">
                  <div className="mb-1.5 text-[11px] font-medium text-ink">
                    Permissões padrão para sessões recebidas
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PERM_LABELS.map(({ key, label }) => {
                      const enabled = remoteState.defaultPermissions[key];
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() =>
                            void onUpdateConfig({
                              defaultPermissions: { [key]: !enabled },
                            })
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                            enabled
                              ? 'border-ok-border bg-ok-bg text-ok'
                              : 'border-line bg-surface text-ink-muted line-through'
                          }`}
                        >
                          {enabled && <Check className="h-2.5 w-2.5" />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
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
                        No Desktop exibe um 2º cursor dedicado; ou use o
                        &ldquo;⚡ Navegador Paralelo&rdquo; para 2º mouse +
                        teclado 100% isolados.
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

                {/* Quick web link */}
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
              {/* AnyDesk Address Book (Saved / Favorites / Recent + Search) */}
              {(remoteState.savedPeers.length > 0 ||
                (remoteState.recentSessions?.length ?? 0) > 0) && (
                <div className="space-y-2 rounded-xl border border-line bg-canvas/70 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {(
                        [
                          ['all', `Salvos (${remoteState.savedPeers.length})`],
                          [
                            'favorites',
                            `Favoritos (${remoteState.savedPeers.filter((p) => p.favorite).length})`,
                          ],
                          [
                            'recent',
                            `Recentes (${remoteState.recentSessions?.length ?? 0})`,
                          ],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setBookFilter(id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                            bookFilter === id
                              ? 'bg-accent text-accent-fg'
                              : 'text-ink-muted hover:bg-elevated hover:text-ink'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2 top-1.5 h-3 w-3 text-ink-subtle" />
                      <input
                        type="text"
                        value={bookSearch}
                        onChange={(e) => setBookSearch(e.target.value)}
                        placeholder="Filtrar PC..."
                        className="h-6 w-40 rounded-md border border-line bg-surface pl-6 pr-2 text-[11px] text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  {bookFilter === 'recent' ? (
                    <div className="max-h-36 space-y-1 overflow-y-auto">
                      {filteredRecent.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-ink-subtle">
                          Nenhuma sessão recente registrada.
                        </div>
                      ) : (
                        filteredRecent.map((rec) => (
                          <button
                            key={rec.id}
                            type="button"
                            onClick={() => {
                              if (rec.direction === 'outgoing') {
                                setTargetId(rec.deviceId);
                                setTargetLabel(rec.label);
                                if (rec.relayUrl) {
                                  setTargetRelayUrl(rec.relayUrl);
                                  targetRelayManualRef.current = true;
                                }
                              }
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left transition hover:border-line-strong"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {rec.direction === 'outgoing' ? (
                                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-accent-text" />
                              ) : (
                                <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-ok" />
                              )}
                              <div className="min-w-0">
                                <div className="truncate text-xs font-medium text-ink">
                                  {rec.label}
                                </div>
                                <div className="font-mono text-[10px] text-ink-muted">
                                  {rec.direction === 'outgoing'
                                    ? rec.deviceId
                                    : 'Conexão recebida'}
                                </div>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-subtle">
                              <Clock className="h-3 w-3" />
                              <span>
                                {formatSessionDuration(rec.durationSec)}
                              </span>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  ) : (
                    <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                      {filteredPeers.length === 0 ? (
                        <div className="col-span-2 py-3 text-center text-[11px] text-ink-subtle">
                          Nenhum computador encontrado neste filtro.
                        </div>
                      ) : (
                        filteredPeers.map((peer) => (
                          <div
                            key={peer.id}
                            className="flex items-center justify-between gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 transition hover:border-line-strong"
                          >
                            <button
                              type="button"
                              onClick={() => void onToggleFavoritePeer(peer.id)}
                              className={`shrink-0 rounded p-0.5 transition ${
                                peer.favorite
                                  ? 'text-amber-400'
                                  : 'text-ink-subtle hover:text-amber-400'
                              }`}
                              title={
                                peer.favorite
                                  ? 'Remover dos favoritos'
                                  : 'Marcar como favorito'
                              }
                            >
                              <Star
                                className={`h-3.5 w-3.5 ${
                                  peer.favorite ? 'fill-current' : ''
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTargetId(peer.deviceId);
                                setTargetLabel(peer.label);
                                setTargetGroup(peer.group || '');
                                if (peer.relayUrl) {
                                  setTargetRelayUrl(peer.relayUrl);
                                  targetRelayManualRef.current = true;
                                }
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-medium text-ink">
                                  {peer.label}
                                </span>
                                {peer.group && (
                                  <span className="shrink-0 rounded bg-canvas px-1.5 py-0.5 text-[9px] text-ink-muted">
                                    {peer.group}
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[10px] text-ink-muted">
                                {peer.deviceId}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRemovePeer(peer.id)}
                              className="rounded p-1 text-ink-subtle transition hover:bg-err-bg hover:text-err"
                              title="Remover do catálogo"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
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
                      Senha pessoal (vazio = pedir aprovação)
                    </span>
                    <input
                      type="password"
                      value={targetPassword}
                      onChange={(e) => setTargetPassword(e.target.value)}
                      placeholder="Senha fixa ou deixe vazio"
                      className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                      Grupo / Tag (opcional)
                    </span>
                    <input
                      type="text"
                      value={targetGroup}
                      onChange={(e) => setTargetGroup(e.target.value)}
                      placeholder="Ex: Servidor, Cliente"
                      maxLength={32}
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
                  <span>Salvar este PC no catálogo de endereços</span>
                </label>

                {viewerError && (
                  <div className="flex items-start gap-2 rounded-lg border border-err-border bg-err-bg px-3 py-2 text-xs text-err">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{viewerError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-line px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:bg-elevated hover:text-ink"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={connectingMode !== null || !targetId.trim()}
                    onClick={() => void triggerConnect('interactive')}
                    className="flex items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent-text transition hover:bg-accent hover:text-accent-fg disabled:opacity-50"
                    title="Conectar sem senha — exibe janela Aceitar / Recusar na tela do PC remoto"
                  >
                    <Hand className="h-3.5 w-3.5" />
                    {connectingMode === 'interactive'
                      ? 'Solicitando...'
                      : 'Pedir Aprovação'}
                  </button>
                  <button
                    type="submit"
                    disabled={connectingMode !== null}
                    className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-50"
                  >
                    {connectingMode === 'password'
                      ? 'Conectando...'
                      : 'Controlar PC'}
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
