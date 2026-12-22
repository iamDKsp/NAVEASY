/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// Isolated-world Chrome-style Password Autofill & Login Form Capture Preload.
// SECURITY INVARIANTS:
// - Runs strictly with sandbox: true, contextIsolation: true, nodeIntegration: false.
// - Exposes ZERO globals to `window` (contextBridge is NEVER called).
// - Never stores or caches plaintext passwords in the renderer; requests decryption
//   from Main ONLY for the single credential explicitly selected by the user.
// - Main Process derives `origin` and `profileId` strictly from Electron frame/viewport metadata.

import { ipcRenderer } from 'electron';
import type { IPC_CHANNELS } from '../shared/ipc';
import type { AutofillCredentialSuggestion } from '../shared/types';

// Keep runtime channel literals inline (type-checked against IPC_CHANNELS)
// so Rollup never emits shared relative chunks under `out/preload/chunks/`,
// which Electron's `sandbox: true` preload loader cannot require().
const PW_QUERY_CH: typeof IPC_CHANNELS.PASSWORD_INTERNAL_QUERY =
  'naveasy:pw-internal:query';
const PW_FILL_CH: typeof IPC_CHANNELS.PASSWORD_INTERNAL_FILL =
  'naveasy:pw-internal:fill';
const PW_CAPTURE_CH: typeof IPC_CHANNELS.PASSWORD_INTERNAL_CAPTURE =
  'naveasy:pw-internal:capture';
const PW_USERNAME_HINT_CH: typeof IPC_CHANNELS.PASSWORD_INTERNAL_USERNAME_HINT =
  'naveasy:pw-internal:username-hint';
const PW_APPLY_FILL_CH: typeof IPC_CHANNELS.PASSWORD_INTERNAL_APPLY_FILL =
  'naveasy:pw-internal:apply-fill';

(function initNavEasyAutofill(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const proto = window.location?.protocol;
  if (proto !== 'http:' && proto !== 'https:') return;

  const USERNAME_POSITIVE_RE =
    /user|usr|email|e-mail|mail|login|signin|account|conta|cpf|cnpj|identif|uid|handle|member|phone|telefone|celular/i;
  const USERNAME_NEGATIVE_RE =
    /search|busca|pesquis|filter|filtro|coupon|cupom|promo|otp|token|code|codigo|captcha|cvv|card|cartao|cep|zip|address|endereco|city|cidade|first.?name|last.?name|sobrenome/i;
  const SUBMIT_TEXT_RE =
    /entrar|login|log in|sign in|acessar|continuar|avancar|avançar|next|submit|confirmar|autenticar|conectar|prosseguir/i;

  let activeInput: HTMLInputElement | null = null;
  let dropdownHost: HTMLDivElement | null = null;
  let dropdownShadow: ShadowRoot | null = null;
  let currentSuggestions: AutofillCredentialSuggestion[] = [];
  let highlightedIndex = -1;
  let querySeq = 0;

  let lastTypedUsername = '';
  let lastTypedPassword = '';
  let lastAutofilledKey: string | null = null;
  let lastCaptureSig = '';
  let lastCaptureAt = 0;

  const nativeValueSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )?.set;

  function setNativeInputValue(input: HTMLInputElement, value: string): void {
    try {
      input.focus({ preventScroll: true });
    } catch {
      // Ignore focus failures on detached nodes
    }
    if (nativeValueSetter) {
      nativeValueSetter.call(input, value);
    } else {
      input.value = value;
    }
    try {
      input.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertReplacementText',
          data: value,
        }),
      );
    } catch {
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function isVisibleElement(el: HTMLElement): boolean {
    if (!el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width >= 20 && rect.height >= 12;
  }

  function isPasswordInput(el: HTMLInputElement): boolean {
    if (el.disabled || el.readOnly) return false;
    return el.type.toLowerCase() === 'password';
  }

  function isCandidateTextInput(el: HTMLInputElement): boolean {
    if (el.disabled || el.readOnly) return false;
    const t = (el.type || 'text').toLowerCase();
    return t === 'text' || t === 'email' || t === 'tel' || t === '';
  }

  function getFieldSignals(el: HTMLInputElement): string {
    return [
      el.autocomplete || '',
      el.name || '',
      el.id || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('data-testid') || '',
    ].join(' ');
  }

  function isLikelyUsernameInput(el: HTMLInputElement): boolean {
    if (!isCandidateTextInput(el)) return false;
    const ac = (el.autocomplete || '').toLowerCase();
    if (ac.includes('username') || ac.includes('email')) return true;
    const t = (el.type || 'text').toLowerCase();
    if (t === 'email') return true;
    const signals = getFieldSignals(el);
    if (USERNAME_NEGATIVE_RE.test(signals)) return false;
    if (USERNAME_POSITIVE_RE.test(signals)) return true;

    // Also qualify if this text input sits inside the same form right before a password field
    const form = el.form;
    if (form) {
      const inputs = Array.from(form.querySelectorAll('input'));
      const pwIdx = inputs.findIndex((inp) => isPasswordInput(inp));
      const selfIdx = inputs.indexOf(el);
      if (pwIdx !== -1 && selfIdx !== -1 && selfIdx < pwIdx) {
        return true;
      }
    }
    return false;
  }

  function findFormContainer(el: HTMLElement): ParentNode {
    if (el instanceof HTMLInputElement && el.form) {
      return el.form;
    }
    let node: HTMLElement | null = el.parentElement;
    for (let depth = 0; depth < 6 && node; depth += 1) {
      if (
        node.tagName === 'FORM' ||
        node.getAttribute('role') === 'dialog' ||
        node.tagName === 'MAIN' ||
        node.tagName === 'SECTION'
      ) {
        return node;
      }
      if (node.querySelectorAll('input').length >= 2) {
        return node;
      }
      node = node.parentElement;
    }
    return document;
  }

  function findLoginPair(anchor?: HTMLInputElement | null): {
    usernameInput: HTMLInputElement | null;
    passwordInput: HTMLInputElement | null;
  } {
    const scope: ParentNode = anchor ? findFormContainer(anchor) : document;
    const allInputs = Array.from(scope.querySelectorAll('input')).filter(
      (i): i is HTMLInputElement =>
        i instanceof HTMLInputElement && !i.disabled && !i.readOnly,
    );

    let passwordInput: HTMLInputElement | null = null;
    if (anchor && isPasswordInput(anchor)) {
      passwordInput = anchor;
    } else {
      passwordInput =
        allInputs.find((i) => isPasswordInput(i) && isVisibleElement(i)) ??
        allInputs.find((i) => isPasswordInput(i)) ??
        null;
    }

    let usernameInput: HTMLInputElement | null = null;
    if (anchor && !isPasswordInput(anchor) && isLikelyUsernameInput(anchor)) {
      usernameInput = anchor;
    } else {
      // Search inputs preceding the password field first
      const pwIndex = passwordInput ? allInputs.indexOf(passwordInput) : -1;
      const beforePw =
        pwIndex > 0 ? allInputs.slice(0, pwIndex).reverse() : allInputs;

      usernameInput =
        beforePw.find(
          (i) =>
            isCandidateTextInput(i) &&
            isVisibleElement(i) &&
            isLikelyUsernameInput(i),
        ) ??
        beforePw.find(
          (i) =>
            isCandidateTextInput(i) &&
            isVisibleElement(i) &&
            !USERNAME_NEGATIVE_RE.test(getFieldSignals(i)),
        ) ??
        null;

      // Fallback to whole document if password was in a split container
      if (!usernameInput && scope !== document) {
        const docInputs = Array.from(document.querySelectorAll('input')).filter(
          (i): i is HTMLInputElement =>
            i instanceof HTMLInputElement &&
            isCandidateTextInput(i) &&
            isVisibleElement(i) &&
            isLikelyUsernameInput(i),
        );
        usernameInput = docInputs[0] ?? null;
      }
    }

    return { usernameInput, passwordInput };
  }

  function extractCredentialsFromScope(scopeEl?: HTMLElement | null): {
    username: string;
    password: string;
  } {
    const anchorInput =
      scopeEl instanceof HTMLInputElement
        ? scopeEl
        : (scopeEl?.querySelector('input[type="password"]') as HTMLInputElement | null) ??
          (document.querySelector('input[type="password"]') as HTMLInputElement | null);

    const { usernameInput, passwordInput } = findLoginPair(anchorInput);
    const password = (passwordInput?.value || lastTypedPassword || '').trimEnd();
    const username = (usernameInput?.value || lastTypedUsername || '').trim();
    return { username, password };
  }

  function emitUsernameHint(username: string): void {
    const trimmed = username.trim();
    if (!trimmed || trimmed.length > 256) return;
    lastTypedUsername = trimmed;
    try {
      ipcRenderer.send(PW_USERNAME_HINT_CH, {
        username: trimmed,
      });
    } catch {
      // Ignore if IPC channel unavailable
    }
  }

  function emitCapture(scopeEl?: HTMLElement | null): void {
    const { username, password } = extractCredentialsFromScope(scopeEl);
    if (!password || password.length === 0 || password.length > 1024) return;

    const sig = `${username.toLowerCase()}\u0000${password}`;
    if (lastAutofilledKey && sig === lastAutofilledKey) {
      return;
    }

    const now = Date.now();
    if (sig === lastCaptureSig && now - lastCaptureAt < 2500) {
      return;
    }
    lastCaptureSig = sig;
    lastCaptureAt = now;

    try {
      ipcRenderer.send(PW_CAPTURE_CH, {
        username,
        password,
        title: document.title || '',
      });
    } catch {
      // Ignore if IPC channel unavailable
    }
  }

  // ============================================================================
  // Closed Shadow-DOM Inline Autofill Dropdown
  // ============================================================================

  function hideDropdown(): void {
    if (dropdownHost) {
      dropdownHost.style.display = 'none';
    }
    currentSuggestions = [];
    highlightedIndex = -1;
  }

  function ensureDropdownHost(): ShadowRoot | null {
    if (dropdownShadow && dropdownHost && dropdownHost.isConnected) {
      return dropdownShadow;
    }
    const root = document.documentElement;
    if (!root) return null;

    const host = document.createElement('div');
    host.setAttribute('data-naveasy-autofill-host', '');
    host.style.position = 'fixed';
    host.style.zIndex = '2147483647';
    host.style.display = 'none';
    host.style.margin = '0';
    host.style.padding = '0';
    host.style.border = '0';
    host.style.pointerEvents = 'auto';

    const shadow = host.attachShadow({ mode: 'closed' });
    root.appendChild(host);
    dropdownHost = host;
    dropdownShadow = shadow;
    return shadow;
  }

  function positionDropdown(target: HTMLInputElement): void {
    if (!dropdownHost) return;
    const rect = target.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      hideDropdown();
      return;
    }
    const width = Math.max(240, Math.min(360, Math.round(rect.width)));
    let left = Math.round(rect.left);
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8);
    }

    const estHeight = Math.min(240, 34 + currentSuggestions.length * 46);
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow >= estHeight + 8 || spaceBelow >= rect.top
        ? Math.round(rect.bottom + 4)
        : Math.max(8, Math.round(rect.top - estHeight - 4));

    dropdownHost.style.left = `${left}px`;
    dropdownHost.style.top = `${top}px`;
    dropdownHost.style.width = `${width}px`;
    dropdownHost.style.display = 'block';
  }

  function applyFillValues(
    username: string,
    password: string,
    anchor?: HTMLInputElement | null,
  ): void {
    const { usernameInput, passwordInput } = findLoginPair(anchor ?? activeInput);
    if (usernameInput && username) {
      setNativeInputValue(usernameInput, username);
      lastTypedUsername = username;
    }
    if (passwordInput && password) {
      setNativeInputValue(passwordInput, password);
      lastTypedPassword = password;
    }
    if (username && password) {
      lastAutofilledKey = `${username.toLowerCase()}\u0000${password}`;
    }
    hideDropdown();
  }

  async function selectSuggestion(item: AutofillCredentialSuggestion): Promise<void> {
    const targetInput = activeInput;
    hideDropdown();
    try {
      const secret = (await ipcRenderer.invoke(
        PW_FILL_CH,
        { credentialId: item.id },
      )) as { username: string; password: string } | null;
      if (!secret) return;
      applyFillValues(secret.username, secret.password, targetInput);
    } catch {
      // Ignore fill errors if page navigated away
    }
  }

  function renderDropdown(target: HTMLInputElement): void {
    if (currentSuggestions.length === 0) {
      hideDropdown();
      return;
    }
    const shadow = ensureDropdownHost();
    if (!shadow) return;

    const isDark =
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;

    const bg = isDark ? '#14161b' : '#ffffff';
    const border = isDark ? '#2c303a' : '#d8dde6';
    const ink = isDark ? '#f3f5f8' : '#111827';
    const muted = isDark ? '#9aa3b2' : '#6b7280';
    const hoverBg = isDark ? '#1f242e' : '#f1f5f9';
    const activeBg = isDark ? 'rgba(59,130,246,0.18)' : 'rgba(37,99,235,0.10)';
    const accent = isDark ? '#60a5fa' : '#2563eb';
    const headerBg = isDark ? '#101217' : '#f8fafc';

    shadow.innerHTML = '';

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      .card {
        background: ${bg};
        border: 1px solid ${border};
        border-radius: 10px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, ${isDark ? '0.52' : '0.16'});
        overflow: hidden;
        color: ${ink};
      }
      .hdr {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 10px;
        font-size: 10.5px;
        font-weight: 600;
        color: ${muted};
        background: ${headerBg};
        border-bottom: 1px solid ${border};
        user-select: none;
      }
      .list {
        max-height: 204px;
        overflow-y: auto;
        padding: 4px;
      }
      .item {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 7px 8px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: ${ink};
        text-align: left;
        cursor: pointer;
        transition: background 120ms ease;
      }
      .item:hover { background: ${hoverBg}; }
      .item.is-active { background: ${activeBg}; }
      .badge {
        width: 24px;
        height: 24px;
        border-radius: 6px;
        background: ${activeBg};
        color: ${accent};
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 700;
        flex-shrink: 0;
      }
      .meta { min-width: 0; flex: 1; }
      .user {
        font-size: 12px;
        font-weight: 600;
        color: ${ink};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sub {
        font-size: 10.5px;
        color: ${muted};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 1px;
      }
    `;
    shadow.appendChild(style);

    const card = document.createElement('div');
    card.className = 'card';

    const hdr = document.createElement('div');
    hdr.className = 'hdr';
    hdr.textContent = '🔑 NavEasy · Usar senha salva';
    card.appendChild(hdr);

    const list = document.createElement('div');
    list.className = 'list';

    currentSuggestions.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `item${idx === highlightedIndex ? ' is-active' : ''}`;
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void selectSuggestion(item);
      });
      btn.addEventListener('mouseenter', () => {
        highlightedIndex = idx;
        const allBtns = list.querySelectorAll('.item');
        allBtns.forEach((b, i) => {
          b.classList.toggle('is-active', i === idx);
        });
      });

      const badge = document.createElement('div');
      badge.className = 'badge';
      badge.textContent = (item.username || item.siteName || 'K')
        .charAt(0)
        .toUpperCase();

      const meta = document.createElement('div');
      meta.className = 'meta';

      const userEl = document.createElement('div');
      userEl.className = 'user';
      userEl.textContent = item.username || '(sem usuário)';

      const subEl = document.createElement('div');
      subEl.className = 'sub';
      subEl.textContent = `${item.host} · ••••••••`;

      meta.appendChild(userEl);
      meta.appendChild(subEl);
      btn.appendChild(badge);
      btn.appendChild(meta);
      list.appendChild(btn);
    });

    card.appendChild(list);
    shadow.appendChild(card);
    positionDropdown(target);
  }

  async function requestSuggestionsForInput(input: HTMLInputElement): Promise<void> {
    if (!isPasswordInput(input) && !isLikelyUsernameInput(input)) {
      hideDropdown();
      return;
    }

    activeInput = input;
    const reqId = ++querySeq;

    try {
      const matches = (await ipcRenderer.invoke(
        PW_QUERY_CH,
      )) as AutofillCredentialSuggestion[];

      if (reqId !== querySeq) return;
      if (document.activeElement !== input || !Array.isArray(matches) || matches.length === 0) {
        hideDropdown();
        return;
      }

      const typed = input.value.trim().toLowerCase();
      const filtered =
        !isPasswordInput(input) && typed.length > 0
          ? matches.filter(
              (m) =>
                m.username.toLowerCase().includes(typed) ||
                m.siteName.toLowerCase().includes(typed),
            )
          : matches;

      if (filtered.length === 0) {
        hideDropdown();
        return;
      }

      currentSuggestions = filtered.slice(0, 6);
      highlightedIndex = 0;
      renderDropdown(input);
    } catch {
      hideDropdown();
    }
  }

  // ============================================================================
  // Event Listeners (Capture Phase — SPA, Multi-Step & Standard Form Compatible)
  // ============================================================================

  document.addEventListener(
    'focusin',
    (ev) => {
      const target = ev.target;
      if (target instanceof HTMLInputElement) {
        if (isPasswordInput(target) || isLikelyUsernameInput(target)) {
          void requestSuggestionsForInput(target);
          return;
        }
      }
      hideDropdown();
    },
    true,
  );

  document.addEventListener(
    'click',
    (ev) => {
      const target = ev.target;
      if (target instanceof HTMLInputElement) {
        if (isPasswordInput(target) || isLikelyUsernameInput(target)) {
          if (currentSuggestions.length === 0) {
            void requestSuggestionsForInput(target);
          }
          return;
        }
      }

      if (dropdownHost && ev.composedPath().includes(dropdownHost)) {
        return;
      }

      // Detect SPA login button clicks when password input is already filled
      if (target instanceof HTMLElement) {
        const btn = target.closest(
          'button, input[type="submit"], [role="button"]',
        ) as HTMLElement | null;
        if (btn) {
          const isSubmitBtn =
            (btn instanceof HTMLButtonElement &&
              (btn.type === 'submit' || !btn.getAttribute('type'))) ||
            (btn instanceof HTMLInputElement && btn.type === 'submit') ||
            SUBMIT_TEXT_RE.test(
              `${btn.textContent || ''} ${btn.getAttribute('aria-label') || ''}`,
            );

          if (isSubmitBtn) {
            const container = findFormContainer(btn);
            const hasPwField = Boolean(
              container.querySelector('input[type="password"]'),
            );
            if (hasPwField) {
              emitCapture(btn);
            } else {
              // Step 1 of multi-step login (e.g. email -> Next)
              const { usernameInput } = findLoginPair(null);
              if (usernameInput?.value.trim()) {
                emitUsernameHint(usernameInput.value);
              }
            }
          }
        }
      }

      hideDropdown();
    },
    true,
  );

  document.addEventListener(
    'input',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLInputElement)) return;

      if (isPasswordInput(target)) {
        lastTypedPassword = target.value;
        lastAutofilledKey = null;
        if (target.value.length > 0) {
          hideDropdown();
        }
      } else if (isLikelyUsernameInput(target)) {
        lastTypedUsername = target.value.trim();
        lastAutofilledKey = null;
        if (target === activeInput && currentSuggestions.length > 0) {
          void requestSuggestionsForInput(target);
        }
      }
    },
    true,
  );

  document.addEventListener(
    'change',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (isLikelyUsernameInput(target) && target.value.trim()) {
        emitUsernameHint(target.value);
      } else if (isPasswordInput(target) && target.value) {
        lastTypedPassword = target.value;
      }
    },
    true,
  );

  document.addEventListener(
    'keydown',
    (ev) => {
      if (
        dropdownHost &&
        dropdownHost.style.display !== 'none' &&
        currentSuggestions.length > 0
      ) {
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          highlightedIndex = (highlightedIndex + 1) % currentSuggestions.length;
          if (activeInput) renderDropdown(activeInput);
          return;
        }
        if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          highlightedIndex =
            (highlightedIndex - 1 + currentSuggestions.length) %
            currentSuggestions.length;
          if (activeInput) renderDropdown(activeInput);
          return;
        }
        if (ev.key === 'Escape') {
          hideDropdown();
          return;
        }
        if (ev.key === 'Enter' && highlightedIndex >= 0) {
          const chosen = currentSuggestions[highlightedIndex];
          if (chosen && activeInput && !activeInput.value) {
            ev.preventDefault();
            void selectSuggestion(chosen);
            return;
          }
          hideDropdown();
        }
      }

      if (ev.key === 'Enter' && ev.target instanceof HTMLInputElement) {
        if (isPasswordInput(ev.target) && ev.target.value) {
          emitCapture(ev.target);
        } else if (isLikelyUsernameInput(ev.target) && ev.target.value.trim()) {
          emitUsernameHint(ev.target.value);
        }
      }
    },
    true,
  );

  document.addEventListener(
    'submit',
    (ev) => {
      const form = ev.target instanceof HTMLElement ? ev.target : null;
      const pw = form?.querySelector('input[type="password"]');
      if (pw instanceof HTMLInputElement && pw.value) {
        emitCapture(pw);
      } else if (form) {
        const { usernameInput } = findLoginPair(null);
        if (usernameInput?.value.trim()) {
          emitUsernameHint(usernameInput.value);
        }
      }
      hideDropdown();
    },
    true,
  );

  window.addEventListener(
    'pagehide',
    () => {
      if (lastTypedPassword) {
        emitCapture(null);
      }
    },
    true,
  );

  window.addEventListener(
    'scroll',
    () => {
      if (activeInput && dropdownHost && dropdownHost.style.display !== 'none') {
        positionDropdown(activeInput);
      }
    },
    true,
  );

  window.addEventListener('resize', () => {
    if (activeInput && dropdownHost && dropdownHost.style.display !== 'none') {
      positionDropdown(activeInput);
    }
  });

  // Main-initiated autofill (e.g. clicking "Preencher" from the TopBar Key popover or Passwords Modal)
  ipcRenderer.on(
    PW_APPLY_FILL_CH,
    (_event, payload: { username?: string; password?: string }) => {
      if (!payload || typeof payload !== 'object') return;
      const username = typeof payload.username === 'string' ? payload.username : '';
      const password = typeof payload.password === 'string' ? payload.password : '';
      applyFillValues(username, password, activeInput);
    },
  );
})();
