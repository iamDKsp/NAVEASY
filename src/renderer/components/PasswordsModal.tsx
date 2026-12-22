import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  CreatePasswordInput,
  PasswordImportResult,
  PasswordManagerSettings,
  PasswordVaultSnapshot,
  Profile,
  SavedPasswordItem,
  SavedPasswordSecret,
  UpdatePasswordInput,
  ViewportState,
} from '@shared/types';
import { validateCreatePasswordInput } from '@shared/ipc';
import { formatTimeShort } from '../utils/format';
import { DarkSelect } from './DarkSelect';

export interface PasswordsModalProps {
  vault: PasswordVaultSnapshot;
  profiles: Profile[];
  activeProfileId: string;
  activeViewport: ViewportState | null;
  initialAddUrl?: string;
  onClose: () => void;
  onNavigate: (url: string) => void;
  onAddPassword: (
    input: CreatePasswordInput,
  ) => Promise<SavedPasswordItem | null>;
  onUpdatePassword: (
    input: UpdatePasswordInput,
  ) => Promise<SavedPasswordItem | null>;
  onRemovePassword: (id: string) => Promise<boolean>;
  onRevealPassword: (id: string) => Promise<SavedPasswordSecret | null>;
  onCopyPassword: (id: string) => Promise<boolean>;
  onFillInViewport: (credentialId: string, viewportId?: string) => Promise<boolean>;
  onRemoveNeverSave: (id: string) => Promise<boolean>;
  onUpdateSettings: (patch: Partial<PasswordManagerSettings>) => Promise<void>;
  onImportCsv: (
    csvText: string,
    profileId?: string,
  ) => Promise<PasswordImportResult>;
  onExportCsv: (profileId?: string) => Promise<void>;
  onGeneratePassword: (length?: number) => Promise<string>;
}

type ModalTab = 'passwords' | 'never-save' | 'settings';

function canAutofillOnViewport(
  viewportUrl: string | undefined,
  savedOrigin: string,
): boolean {
  if (!viewportUrl) return false;
  try {
    const p = new URL(viewportUrl);
    const s = new URL(savedOrigin);
    if (p.origin.toLowerCase() === s.origin.toLowerCase()) return true;
    if (p.protocol === 'https:' && s.protocol === 'https:' && p.port === s.port) {
      return (
        p.hostname.toLowerCase().replace(/^www\./, '') ===
        s.hostname.toLowerCase().replace(/^www\./, '')
      );
    }
    return false;
  } catch {
    return false;
  }
}

export const PasswordsModal: React.FC<PasswordsModalProps> = ({
  vault,
  profiles,
  activeProfileId,
  activeViewport,
  initialAddUrl,
  onClose,
  onNavigate,
  onAddPassword,
  onUpdatePassword,
  onRemovePassword,
  onRevealPassword,
  onCopyPassword,
  onFillInViewport,
  onRemoveNeverSave,
  onUpdateSettings,
  onImportCsv,
  onExportCsv,
  onGeneratePassword,
}) => {
  const persistentProfiles = useMemo(
    () => profiles.filter((p) => p.kind === 'persist'),
    [profiles],
  );

  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ?? profiles[0];
  const isActiveEphemeral = activeProfile?.kind === 'temp';

  const [selectedProfileId, setSelectedProfileId] = useState<string>(() => {
    if (activeProfile?.kind === 'persist') return activeProfile.id;
    return persistentProfiles[0]?.id ?? 'default';
  });
  const [tab, setTab] = useState<ModalTab>('passwords');
  const [search, setSearch] = useState('');

  // Revealed plaintext passwords (strictly in ephemeral modal state, cleared on close!)
  const [revealedMap, setRevealedMap] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add / Edit credential form state
  const [formOpen, setFormOpen] = useState<boolean>(Boolean(initialAddUrl));
  const [editingItem, setEditingItem] = useState<SavedPasswordItem | null>(null);
  const [formUrl, setFormUrl] = useState(initialAddUrl ?? '');
  const [formSiteName, setFormSiteName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formNote, setFormNote] = useState('');
  const [formShowPassword, setFormShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);

  // CSV Import state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importFeedback, setImportFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (formOpen) {
          setFormOpen(false);
          setEditingItem(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [formOpen, onClose]);

  const profileOptions = useMemo(
    () =>
      persistentProfiles.map((p) => ({
        value: p.id,
        label: p.name,
        sublabel: p.partition,
        badge: p.isDefault ? 'Padrão' : 'Disco',
      })),
    [persistentProfiles],
  );

  const profilePasswords = useMemo(
    () => vault.items.filter((item) => item.profileId === selectedProfileId),
    [vault.items, selectedProfileId],
  );

  const filteredPasswords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return profilePasswords;
    return profilePasswords.filter(
      (item) =>
        item.siteName.toLowerCase().includes(q) ||
        item.host.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        item.username.toLowerCase().includes(q) ||
        (item.note ?? '').toLowerCase().includes(q),
    );
  }, [profilePasswords, search]);

  const profileNeverSave = useMemo(
    () => vault.neverSave.filter((n) => n.profileId === selectedProfileId),
    [vault.neverSave, selectedProfileId],
  );

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1600);
  };

  const handleToggleReveal = async (item: SavedPasswordItem) => {
    if (revealedMap[item.id] !== undefined) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      return;
    }
    const secret = await onRevealPassword(item.id);
    if (secret) {
      setRevealedMap((prev) => ({ ...prev, [item.id]: secret.password }));
    }
  };

  const handleCopyUsername = (item: SavedPasswordItem) => {
    if (!item.username) return;
    void navigator.clipboard?.writeText(item.username).catch(() => {});
    markCopied(`user:${item.id}`);
  };

  const handleCopyPassword = async (item: SavedPasswordItem) => {
    const ok = await onCopyPassword(item.id);
    if (ok) {
      markCopied(`pass:${item.id}`);
    }
  };

  const openAddForm = (prefillUrl = '') => {
    setEditingItem(null);
    setFormUrl(prefillUrl || activeViewport?.url || '');
    setFormSiteName('');
    setFormUsername('');
    setFormPassword('');
    setFormNote('');
    setFormShowPassword(false);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = async (item: SavedPasswordItem) => {
    setFormError(null);
    const secret =
      revealedMap[item.id] !== undefined
        ? { id: item.id, username: item.username, password: revealedMap[item.id] }
        : await onRevealPassword(item.id);
    setEditingItem(item);
    setFormUrl(item.url);
    setFormSiteName(item.siteName);
    setFormUsername(item.username);
    setFormPassword(secret?.password ?? '');
    setFormNote(item.note ?? '');
    setFormShowPassword(false);
    setFormOpen(true);
  };

  const handleGenerate = async () => {
    const generated = await onGeneratePassword(16);
    setFormPassword(generated);
    setFormShowPassword(true);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (editingItem) {
      if (!formPassword) {
        setFormError('A senha não pode estar vazia.');
        return;
      }
      setFormSaving(true);
      try {
        await onUpdatePassword({
          id: editingItem.id,
          url: formUrl.trim(),
          siteName: formSiteName.trim() || undefined,
          username: formUsername.trim(),
          password: formPassword,
          note: formNote.trim(),
        });
        setRevealedMap((prev) => {
          const next = { ...prev };
          delete next[editingItem.id];
          return next;
        });
        setFormOpen(false);
        setEditingItem(null);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : String(err));
      } finally {
        setFormSaving(false);
      }
      return;
    }

    const payload: CreatePasswordInput = {
      profileId: selectedProfileId,
      url: formUrl.trim(),
      siteName: formSiteName.trim() || undefined,
      username: formUsername.trim(),
      password: formPassword,
      note: formNote.trim() || undefined,
    };
    const check = validateCreatePasswordInput(payload);
    if (!check.ok) {
      setFormError(check.error);
      return;
    }

    setFormSaving(true);
    try {
      await onAddPassword(check.value);
      setFormOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setFormSaving(false);
    }
  };

  const handleCsvFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setImportFeedback(null);
    try {
      const text = await file.text();
      const res = await onImportCsv(text, selectedProfileId);
      if (res.ok) {
        setImportFeedback({
          ok: true,
          message: `Importação concluída: ${res.imported} nova(s), ${res.updated} atualizada(s)${res.skipped ? `, ${res.skipped} ignorada(s)` : ''}.`,
        });
      } else {
        setImportFeedback({
          ok: false,
          message: res.error || 'Falha ao importar arquivo CSV.',
        });
      }
    } catch (err) {
      setImportFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      data-passwords-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center modal-backdrop p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-modal flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-line-strong bg-surface">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent-border bg-accent-soft text-accent-text">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">
                  Gerenciador de Senhas
                </h3>
                <span className="inline-flex items-center gap-1 rounded border border-ok-border bg-ok-bg px-1.5 py-0.5 text-[10px] font-medium text-ok">
                  <ShieldCheck className="h-3 w-3" />
                  {vault.encryptionMode === 'os-safe-storage'
                    ? 'Criptografia do SO (DPAPI/Keychain)'
                    : 'AES-256-GCM local'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                Salve, preencha automaticamente e gerencie logins com segurança isolada por perfil.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {profileOptions.length > 1 && (
              <DarkSelect
                value={selectedProfileId}
                options={profileOptions}
                onChange={setSelectedProfileId}
                overlayId="modal-passwords-profile"
                className="h-7 w-40"
              />
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
              title="Fechar (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Ephemeral profile notice */}
        {isActiveEphemeral && (
          <div className="flex items-center gap-2 border-b border-warn-border bg-warn-bg px-5 py-2 text-[11px] text-warn">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            <span>
              Você está navegando em um perfil efêmero (RAM). Perfis efêmeros nunca salvam senhas em disco — exibindo o cofre do perfil persistente selecionado.
            </span>
          </div>
        )}

        {/* Tabs */}
        <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-alt px-5 py-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('passwords')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'passwords'
                  ? 'bg-elevated text-ink'
                  : 'text-ink-muted hover:bg-elevated/60 hover:text-ink'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              Senhas salvas
              <span className="rounded bg-canvas px-1.5 py-[1px] font-mono text-[10px] text-ink-secondary">
                {profilePasswords.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTab('never-save')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'never-save'
                  ? 'bg-elevated text-ink'
                  : 'text-ink-muted hover:bg-elevated/60 hover:text-ink'
              }`}
            >
              <Ban className="h-3.5 w-3.5" />
              Nunca salvar
              {profileNeverSave.length > 0 && (
                <span className="rounded bg-canvas px-1.5 py-[1px] font-mono text-[10px] text-ink-secondary">
                  {profileNeverSave.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === 'settings'
                  ? 'bg-elevated text-ink'
                  : 'text-ink-muted hover:bg-elevated/60 hover:text-ink'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
              Configurações &amp; CSV
            </button>
          </div>

          {tab === 'passwords' && !formOpen && (
            <button
              type="button"
              data-passwords-action="add"
              onClick={() => openAddForm()}
              className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar senha
            </button>
          )}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {tab === 'passwords' && (
            <div className="space-y-4">
              {/* Inline Add / Edit Form */}
              {formOpen && (
                <form
                  onSubmit={(e) => void handleFormSubmit(e)}
                  data-passwords-form="true"
                  className="space-y-3 rounded-xl border border-accent-border bg-canvas p-4"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-ink">
                      {editingItem ? 'Editar senha salva' : 'Adicionar nova senha'}
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setFormOpen(false);
                        setEditingItem(null);
                      }}
                      className="rounded p-1 text-ink-muted hover:bg-elevated hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                        Site / URL *
                      </label>
                      <input
                        type="text"
                        autoFocus
                        value={formUrl}
                        onChange={(e) => setFormUrl(e.target.value)}
                        placeholder="https://github.com/login"
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                        Nome do site (opcional)
                      </label>
                      <input
                        type="text"
                        value={formSiteName}
                        onChange={(e) => setFormSiteName(e.target.value)}
                        placeholder="Ex: GitHub, Painel Admin..."
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                        Usuário / E-mail
                      </label>
                      <input
                        type="text"
                        value={formUsername}
                        onChange={(e) => setFormUsername(e.target.value)}
                        placeholder="usuario@empresa.com"
                        className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label className="text-[11px] font-medium text-ink-secondary">
                          Senha *
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleGenerate()}
                          className="inline-flex items-center gap-1 text-[10.5px] font-medium text-accent-text hover:underline"
                        >
                          <Wand2 className="h-3 w-3" />
                          Gerar senha forte
                        </button>
                      </div>
                      <div className="relative flex items-center">
                        <input
                          type={formShowPassword ? 'text' : 'password'}
                          value={formPassword}
                          onChange={(e) => setFormPassword(e.target.value)}
                          placeholder="Digite ou gere uma senha"
                          className="w-full rounded-lg border border-line bg-surface py-1.5 pl-3 pr-8 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setFormShowPassword((prev) => !prev)}
                          className="absolute right-2 text-ink-muted hover:text-ink"
                          title={formShowPassword ? 'Ocultar' : 'Mostrar'}
                        >
                          {formShowPassword ? (
                            <EyeOff className="h-3.5 w-3.5" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-ink-secondary">
                      Observação (opcional)
                    </label>
                    <input
                      type="text"
                      value={formNote}
                      onChange={(e) => setFormNote(e.target.value)}
                      placeholder="Ex: Conta de homologação, código 2FA reserva..."
                      className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                    />
                  </div>

                  {formError && (
                    <div className="flex items-start gap-2 rounded-lg border border-err-border bg-err-bg px-3 py-2 text-xs text-err">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setFormOpen(false);
                        setEditingItem(null);
                      }}
                      className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:bg-elevated"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={formSaving}
                      className="rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-50"
                    >
                      {formSaving
                        ? 'Salvando...'
                        : editingItem
                          ? 'Salvar alterações'
                          : 'Salvar senha'}
                    </button>
                  </div>
                </form>
              )}

              {/* Search Bar */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Pesquisar senhas por site, URL ou usuário..."
                  className="h-9 w-full rounded-lg border border-line bg-canvas pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                />
              </div>

              {/* Saved Credentials List */}
              {filteredPasswords.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-canvas/50 px-6 py-10 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-surface text-ink-muted">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <h4 className="mt-3 text-xs font-semibold text-ink">
                    {search.trim()
                      ? 'Nenhuma senha encontrada para essa busca'
                      : 'Nenhuma senha salva neste perfil ainda'}
                  </h4>
                  <p className="mt-1 max-w-sm text-[11px] text-ink-muted">
                    {search.trim()
                      ? 'Tente buscar por outro domínio ou e-mail.'
                      : 'Ao preencher uma senha em qualquer site, o NavEasy exibirá a barra "Salvar senha?" — ou você pode adicionar manualmente ou importar um CSV do Chrome.'}
                  </p>
                  {!search.trim() && !formOpen && (
                    <div className="mt-4 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openAddForm()}
                        className="flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Adicionar senha
                      </button>
                      <button
                        type="button"
                        onClick={() => setTab('settings')}
                        className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Importar do Chrome
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredPasswords.map((item) => {
                    const revealed = revealedMap[item.id];
                    const isRevealed = revealed !== undefined;
                    const matchesCurrentTab = canAutofillOnViewport(
                      activeViewport?.url,
                      item.origin,
                    );
                    const isConfirming = confirmDeleteId === item.id;

                    return (
                      <div
                        key={item.id}
                        data-password-item={item.id}
                        className="rounded-xl border border-line bg-canvas p-3 transition hover:border-line-strong"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface font-mono text-xs font-bold text-accent-text">
                              {(item.siteName || item.host || 'S')
                                .charAt(0)
                                .toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-xs font-semibold text-ink">
                                  {item.siteName}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onNavigate(item.url);
                                  }}
                                  title={`Abrir ${item.url}`}
                                  className="inline-flex items-center gap-1 truncate font-mono text-[10.5px] text-ink-muted transition hover:text-accent-text"
                                >
                                  <span className="truncate">{item.host}</span>
                                  <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                                </button>
                                {matchesCurrentTab && (
                                  <span className="rounded border border-ok-border bg-ok-bg px-1.5 py-[1px] text-[9.5px] font-medium text-ok">
                                    Site aberto
                                  </span>
                                )}
                              </div>

                              {/* Username & Password fields */}
                              <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                <div className="flex items-center justify-between gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1">
                                  <div className="min-w-0">
                                    <div className="text-[9.5px] uppercase tracking-wider text-ink-subtle">
                                      Usuário
                                    </div>
                                    <div className="truncate text-xs text-ink">
                                      {item.username || (
                                        <span className="italic text-ink-muted">
                                          (sem usuário)
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {item.username && (
                                    <button
                                      type="button"
                                      onClick={() => handleCopyUsername(item)}
                                      title="Copiar usuário"
                                      className="shrink-0 rounded p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
                                    >
                                      {copiedKey === `user:${item.id}` ? (
                                        <Check className="h-3.5 w-3.5 text-ok" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  )}
                                </div>

                                <div className="flex items-center justify-between gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1">
                                  <div className="min-w-0">
                                    <div className="text-[9.5px] uppercase tracking-wider text-ink-subtle">
                                      Senha
                                    </div>
                                    <div className="truncate font-mono text-xs text-ink">
                                      {isRevealed
                                        ? revealed
                                        : '•'.repeat(
                                            Math.max(
                                              8,
                                              Math.min(18, item.passwordLength),
                                            ),
                                          )}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleReveal(item)}
                                      title={
                                        isRevealed
                                          ? 'Ocultar senha'
                                          : 'Mostrar senha'
                                      }
                                      className="rounded p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
                                    >
                                      {isRevealed ? (
                                        <EyeOff className="h-3.5 w-3.5" />
                                      ) : (
                                        <Eye className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyPassword(item)}
                                      title="Copiar senha"
                                      className="rounded p-1 text-ink-muted transition hover:bg-elevated hover:text-ink"
                                    >
                                      {copiedKey === `pass:${item.id}` ? (
                                        <Check className="h-3.5 w-3.5 text-ok" />
                                      ) : (
                                        <Copy className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {item.note && (
                                <div className="mt-1.5 text-[11px] text-ink-muted">
                                  Nota: {item.note}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Row Actions */}
                          <div className="flex shrink-0 items-center gap-1">
                            {matchesCurrentTab && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await onFillInViewport(
                                    item.id,
                                    activeViewport?.id,
                                  );
                                  if (ok) onClose();
                                }}
                                title="Preencher esta senha na página ativa"
                                className="flex items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-1 text-[11px] font-medium text-accent-text transition hover:opacity-90"
                              >
                                <Sparkles className="h-3 w-3" />
                                Preencher
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => void openEditForm(item)}
                              title="Editar credencial"
                              className="rounded-md border border-line bg-surface p-1.5 text-ink-muted transition hover:border-line-strong hover:text-ink"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>

                            {isConfirming ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setConfirmDeleteId(null);
                                    await onRemovePassword(item.id);
                                  }}
                                  className="rounded-md bg-err-solid px-2 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] text-ink-secondary hover:bg-elevated"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(item.id)}
                                title="Excluir senha salva"
                                className="rounded-md border border-line bg-surface p-1.5 text-ink-muted transition hover:border-err-border hover:bg-err-bg hover:text-err"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex items-center justify-between text-[10px] text-ink-subtle">
                          <span className="truncate font-mono">{item.origin}</span>
                          <span>
                            {item.lastUsedAt
                              ? `Último uso: ${formatTimeShort(item.lastUsedAt)}`
                              : `Atualizada: ${formatTimeShort(item.updatedAt)}`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'never-save' && (
            <div className="space-y-3">
              <p className="text-xs text-ink-muted">
                O NavEasy nunca perguntará para salvar senhas nos sites abaixo. Remova um site da lista para voltar a receber a opção de salvar.
              </p>

              {profileNeverSave.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-canvas/50 p-8 text-center text-xs text-ink-muted">
                  Nenhum site bloqueado na lista &ldquo;Nunca salvar&rdquo;.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {profileNeverSave.map((site) => (
                    <div
                      key={site.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-ink">
                          {site.host}
                        </div>
                        <div className="truncate font-mono text-[10px] text-ink-muted">
                          {site.origin}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onRemoveNeverSave(site.id)}
                        className="flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] text-ink-secondary transition hover:border-err-border hover:text-err"
                      >
                        <Trash2 className="h-3 w-3" />
                        Remover
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-4">
              {/* Chrome-style toggles */}
              <div className="space-y-2 rounded-xl border border-line bg-canvas p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Comportamento automático
                </div>

                <button
                  type="button"
                  onClick={() =>
                    void onUpdateSettings({
                      offerToSave: !vault.settings.offerToSave,
                    })
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Oferecer para salvar senhas
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      Mostra a barra &ldquo;Salvar senha?&rdquo; ou &ldquo;Atualizar senha?&rdquo; automaticamente quando você fizer login em um site.
                    </div>
                  </div>
                  <span
                    className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                      vault.settings.offerToSave ? 'bg-accent' : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full transition-transform ${
                        vault.settings.offerToSave
                          ? 'translate-x-4 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void onUpdateSettings({
                      autoFillEnabled: !vault.settings.autoFillEnabled,
                    })
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-elevated"
                >
                  <div>
                    <div className="text-xs font-medium text-ink">
                      Preenchimento automático nos formulários
                    </div>
                    <div className="text-[11px] text-ink-muted">
                      Exibe a lista de contas salvas ao clicar em campos de usuário ou senha no site correspondente.
                    </div>
                  </div>
                  <span
                    className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition ${
                      vault.settings.autoFillEnabled
                        ? 'bg-accent'
                        : 'bg-line-strong'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full transition-transform ${
                        vault.settings.autoFillEnabled
                          ? 'translate-x-4 bg-accent-fg'
                          : 'translate-x-0 bg-white'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {/* Chrome CSV Import / Export */}
              <div className="space-y-3 rounded-xl border border-line bg-canvas p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Importar &amp; Exportar (Compatível com Google Chrome / Edge / Brave)
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-surface p-3">
                    <div>
                      <div className="text-xs font-semibold text-ink">
                        Importar senhas (.csv)
                      </div>
                      <p className="mt-1 text-[11px] text-ink-muted">
                        No Chrome, acesse{' '}
                        <code className="font-mono text-[10px]">
                          chrome://password-manager/settings
                        </code>
                        , exporte em CSV e importe aqui. Todas as senhas são criptografadas imediatamente.
                      </p>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => void handleCsvFileSelected(e)}
                    />
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 py-1.5 text-xs font-medium text-accent-text transition hover:opacity-90 disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {importing ? 'Importando...' : 'Selecionar arquivo CSV'}
                    </button>
                  </div>

                  <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-surface p-3">
                    <div>
                      <div className="text-xs font-semibold text-ink">
                        Exportar senhas (.csv)
                      </div>
                      <p className="mt-1 text-[11px] text-ink-muted">
                        Exporta as senhas deste perfil em formato CSV compatível com o Chrome. Atenção: o arquivo CSV exportado fica em texto legível.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={profilePasswords.length === 0}
                      onClick={() => void onExportCsv(selectedProfileId)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:text-ink disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Exportar {profilePasswords.length} senha(s)
                    </button>
                  </div>
                </div>

                {importFeedback && (
                  <div
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                      importFeedback.ok
                        ? 'border-ok-border bg-ok-bg text-ok'
                        : 'border-err-border bg-err-bg text-err'
                    }`}
                  >
                    {importFeedback.ok ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{importFeedback.message}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
