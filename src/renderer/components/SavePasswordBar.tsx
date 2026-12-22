import React, { useEffect, useState } from 'react';
import { Ban, Check, Eye, EyeOff, KeyRound, X } from 'lucide-react';
import type { PendingPasswordPrompt } from '@shared/types';

export interface SavePasswordBarProps {
  prompt: PendingPasswordPrompt;
  onResolve: (input: {
    promptId: string;
    action: 'save' | 'never' | 'dismiss';
    username?: string;
    password?: string;
    siteName?: string;
  }) => Promise<boolean>;
}

export const SavePasswordBar: React.FC<SavePasswordBarProps> = ({
  prompt,
  onResolve,
}) => {
  const [username, setUsername] = useState(prompt.username);
  const [password, setPassword] = useState(prompt.password);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setUsername(prompt.username);
    setPassword(prompt.password);
    setShowPassword(false);
    setSubmitting(false);
  }, [prompt.promptId, prompt.username, prompt.password]);

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting || !password) return;
    setSubmitting(true);
    try {
      await onResolve({
        promptId: prompt.promptId,
        action: 'save',
        username: username.trim(),
        password,
        siteName: prompt.siteName,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleNever = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onResolve({
        promptId: prompt.promptId,
        action: 'never',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onResolve({
        promptId: prompt.promptId,
        action: 'dismiss',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isUpdate = prompt.kind === 'update';

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      data-save-password-bar="true"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-accent-border bg-surface px-3 py-2 text-xs select-none"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
        <div className="flex shrink-0 items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md border border-accent-border bg-accent-soft text-accent-text">
            <KeyRound className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <span className="font-semibold text-ink">
              {isUpdate ? 'Atualizar senha' : 'Salvar senha'}
            </span>{' '}
            <span className="text-ink-muted">para</span>{' '}
            <span className="font-mono text-[11px] font-medium text-accent-text">
              {prompt.host}
            </span>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Usuário ou e-mail"
            aria-label="Usuário ou e-mail"
            data-password-prompt-input="username"
            className="h-7 w-44 rounded-md border border-line bg-canvas px-2 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none sm:w-52"
          />

          <div className="relative flex items-center">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Senha"
              aria-label="Senha"
              data-password-prompt-input="password"
              className="h-7 w-36 rounded-md border border-line bg-canvas pl-2 pr-7 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none sm:w-44"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              className="absolute right-1.5 rounded p-0.5 text-ink-muted transition hover:text-ink"
            >
              {showPassword ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="submit"
          disabled={submitting || !password}
          data-password-prompt-action="save"
          className="flex h-7 items-center gap-1 rounded-md bg-accent px-3 text-xs font-semibold text-accent-fg transition hover:bg-accent-hover disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          {isUpdate ? 'Atualizar' : 'Salvar'}
        </button>

        {!isUpdate && (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleNever()}
            data-password-prompt-action="never"
            title="Nunca perguntar para salvar senhas neste site"
            className="flex h-7 items-center gap-1 rounded-md border border-line bg-canvas px-2.5 text-xs font-medium text-ink-secondary transition hover:border-line-strong hover:bg-elevated hover:text-ink disabled:opacity-50"
          >
            <Ban className="h-3 w-3" />
            Nunca
          </button>
        )}

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDismiss()}
          data-password-prompt-action="dismiss"
          title="Agora não"
          className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-elevated hover:text-ink disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </form>
  );
};
