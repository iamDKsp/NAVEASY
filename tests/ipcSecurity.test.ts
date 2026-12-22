import { describe, expect, it } from 'vitest';
import {
  IPC_CHANNELS,
  buildChromeClientHintsHeaders,
  buildNativeDesktopUserAgent,
  buildReducedChromeUserAgent,
  buildSearchUrl,
  isAllowedNavigationUrl,
  isOAuthPopupUrl,
  isProtectedAuthUrl,
  validateBookmarkInput,
  validateCreatePasswordInput,
  validateCreateTabInput,
  validateCreateViewportInput,
  validateHistoryQuery,
  validateId,
  validateJwtInput,
  validateMockImportInput,
  validateMockMoveInput,
  validateMockRuleInput,
  validateMockRulePatch,
  validateNavigationUrl,
  validateNetworkConditionPreset,
  validateOmniboxQuery,
  validatePasswordImportCsvInput,
  validatePasswordPromptResolution,
  validatePasswordSettingsPatch,
  validatePreferencesPatch,
  validateProfileInput,
  validateProxyConfig,
  validateRemoveCookieInput,
  validateReplayRequestInput,
  validateScreenshotMode,
  validateSearchEngineId,
  validateSecurityExportInput,
  validateSetCookieInput,
  validateUpdatePasswordInput,
  validateViewportBounds,
  validateWebStorageKind,
  validateWebStorageRemoveInput,
  validateWebStorageSetInput,
} from '../src/shared/ipc';

describe('URL Scheme Allowlist & Smart Normalization (validateNavigationUrl / isAllowedNavigationUrl)', () => {
  it('allows standard https:// and http:// URLs', () => {
    expect(validateNavigationUrl('https://example.com')).toEqual({
      ok: true,
      value: 'https://example.com/',
    });
    expect(
      validateNavigationUrl('https://api.example.com:8443/v1/users?active=true#top'),
    ).toEqual({
      ok: true,
      value: 'https://api.example.com:8443/v1/users?active=true#top',
    });
    expect(validateNavigationUrl('http://example.com')).toEqual({
      ok: true,
      value: 'http://example.com/',
    });
    expect(validateNavigationUrl('   https://example.com/app   ')).toEqual({
      ok: true,
      value: 'https://example.com/app',
    });
  });

  it('normalizes bare localhost/loopback to http:// and valid bare domains to https://', () => {
    expect(validateNavigationUrl('http://localhost:3000')).toEqual({
      ok: true,
      value: 'http://localhost:3000/',
    });
    expect(validateNavigationUrl('https://localhost:8443/login')).toEqual({
      ok: true,
      value: 'https://localhost:8443/login',
    });
    expect(validateNavigationUrl('localhost:5173')).toEqual({
      ok: true,
      value: 'http://localhost:5173/',
    });
    expect(validateNavigationUrl('localhost:5173/dashboard?tab=1')).toEqual({
      ok: true,
      value: 'http://localhost:5173/dashboard?tab=1',
    });
    expect(validateNavigationUrl('localhost')).toEqual({
      ok: true,
      value: 'http://localhost/',
    });
    expect(validateNavigationUrl('127.0.0.1:8080/health')).toEqual({
      ok: true,
      value: 'http://127.0.0.1:8080/health',
    });
    expect(validateNavigationUrl('[::1]:4000')).toEqual({
      ok: true,
      value: 'http://[::1]:4000/',
    });

    // Smart bare-domain, IPv4, host:port, and typo normalization (v2.1)
    expect(validateNavigationUrl('example.com')).toEqual({
      ok: true,
      value: 'https://example.com/',
    });
    expect(validateNavigationUrl('www.tecfag.com.br')).toEqual({
      ok: true,
      value: 'https://www.tecfag.com.br/',
    });
    expect(validateNavigationUrl('sub.domain.com:8443/docs?q=1#top')).toEqual({
      ok: true,
      value: 'https://sub.domain.com:8443/docs?q=1#top',
    });
    expect(validateNavigationUrl('sub.domain.dev:8443/path?q=a b')).toEqual({
      ok: true,
      value: 'https://sub.domain.dev:8443/path?q=a%20b',
    });
    expect(validateNavigationUrl('https://example.com/path with spaces')).toEqual({
      ok: true,
      value: 'https://example.com/path%20with%20spaces',
    });
    expect(validateNavigationUrl('github.com/electron/electron')).toEqual({
      ok: true,
      value: 'https://github.com/electron/electron',
    });

    // Private/LAN IPv4 and single-label host:port auto-prefix http://
    expect(validateNavigationUrl('192.168.1.10:3000')).toEqual({
      ok: true,
      value: 'http://192.168.1.10:3000/',
    });
    expect(validateNavigationUrl('10.0.0.5/api')).toEqual({
      ok: true,
      value: 'http://10.0.0.5/api',
    });
    expect(validateNavigationUrl('172.16.0.1')).toEqual({
      ok: true,
      value: 'http://172.16.0.1/',
    });
    expect(validateNavigationUrl('intranet:8080')).toEqual({
      ok: true,
      value: 'http://intranet:8080/',
    });
    expect(validateNavigationUrl('api:3000/v1')).toEqual({
      ok: true,
      value: 'http://api:3000/v1',
    });

    // Missing double-slash typos repaired cleanly
    expect(validateNavigationUrl('https:google.com')).toEqual({
      ok: true,
      value: 'https://google.com/',
    });
    expect(validateNavigationUrl('http:localhost:3000/health')).toEqual({
      ok: true,
      value: 'http://localhost:3000/health',
    });

    // Can opt out of bare domain normalization explicitly
    expect(
      validateNavigationUrl('example.com', { allowBareDomains: false }).ok,
    ).toBe(false);
  });

  it('supports optional address-bar search fallback while STILL blocking all dangerous schemes', () => {
    expect(
      validateNavigationUrl('youtube', { allowSearchFallback: true }),
    ).toEqual({
      ok: true,
      value: 'https://www.google.com/search?q=youtube',
    });
    expect(
      validateNavigationUrl('react docs hooks', { allowSearchFallback: true }),
    ).toEqual({
      ok: true,
      value: 'https://www.google.com/search?q=react%20docs%20hooks',
    });
    expect(
      validateNavigationUrl('example.com docs', { allowSearchFallback: true }),
    ).toEqual({
      ok: true,
      value: 'https://www.google.com/search?q=example.com%20docs',
    });

    // Multi-engine search fallback (v2.3)
    expect(
      validateNavigationUrl('electron security', {
        allowSearchFallback: true,
        searchEngine: 'duckduckgo',
      }),
    ).toEqual({
      ok: true,
      value: 'https://duckduckgo.com/?q=electron%20security',
    });
    expect(
      validateNavigationUrl('typescript generics', {
        allowSearchFallback: true,
        searchEngine: 'bing',
      }),
    ).toEqual({
      ok: true,
      value: 'https://www.bing.com/search?q=typescript%20generics',
    });
    expect(
      validateNavigationUrl('privacy browser', {
        allowSearchFallback: true,
        searchEngine: 'brave',
      }),
    ).toEqual({
      ok: true,
      value: 'https://search.brave.com/search?q=privacy%20browser',
    });

    // Default remains strict (no search fallback unless explicitly enabled)
    expect(validateNavigationUrl('youtube').ok).toBe(false);
    expect(validateNavigationUrl('react docs').ok).toBe(false);

    // Forbidden schemes MUST NEVER fall back to search even with allowSearchFallback: true
    const mustStayBlockedEvenWithSearch = [
      'file:///etc/passwd',
      'file:8080',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'chrome://settings',
      'chrome-extension://abcdef/popup.html',
      'devtools://devtools/bundled/inspector.html',
      'about:blank',
      'vbscript:msgbox(1)',
      'ftp://files.example.com/secret.zip',
      'smb://10.0.0.1/share',
      'ws://localhost:8080/socket',
      'view-source:https://example.com',
      'https://exa mple.com/bad-host',
    ];
    for (const bad of mustStayBlockedEvenWithSearch) {
      expect(
        validateNavigationUrl(bad, {
          allowBareLocalhost: true,
          allowBareDomains: true,
          allowSearchFallback: true,
        }).ok,
        `Expected "${bad}" to stay blocked even with allowSearchFallback: true`,
      ).toBe(false);
    }
  });

  it('rejects all dangerous, disallowed, and unknown URL schemes', () => {
    const blockedUrls = [
      'file:///etc/passwd',
      'file:///C:/Windows/System32/cmd.exe',
      'FILE:///etc/hosts',
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'data:text/html,<script>alert(1)</script>',
      'data:application/javascript,alert(1)',
      'chrome://settings',
      'chrome-extension://abcdef/popup.html',
      'devtools://devtools/bundled/inspector.html',
      'vbscript:msgbox(1)',
      'about:blank',
      'about:srcdoc',
      'ftp://files.example.com/secret.zip',
      'ftps://files.example.com/secret.zip',
      'blob:https://example.com/550e8400-e29b-41d4-a716-446655440000',
      'filesystem:https://example.com/temporary/file.txt',
      'ws://localhost:8080/socket',
      'wss://example.com/socket',
      'mailto:security@example.com',
      'tel:+5511999999999',
      'view-source:https://example.com',
      'smb://10.0.0.1/share',
      'customscheme:evil.com',
      'ms-msdt:foo.bar',
    ];

    for (const url of blockedUrls) {
      const res = validateNavigationUrl(url);
      expect(res.ok, `Expected "${url}" to be rejected`).toBe(false);
      expect(
        isAllowedNavigationUrl(url),
        `Expected isAllowedNavigationUrl("${url}") to be false`,
      ).toBe(false);
    }
  });

  it('rejects malformed, empty, non-string, oversized, single-label, or control-char URLs', () => {
    const invalidInputs: unknown[] = [
      '',
      '   ',
      null,
      undefined,
      12345,
      { url: 'https://example.com' },
      'notadomain',
      'http://',
      'https://',
      'http://localhost:99999',
      'http://localhost:0',
      'intranet:99999',
      '999.999.1.1',
      'file:8080',
      'data:3000',
      'https://exa mple.com/path',
      'http://local host:3000',
      'https://example.com/\r\nX-Injected: 1',
      'https://example.com/\u0000evil',
      `https://example.com/${'a'.repeat(8200)}`,
    ];

    for (const input of invalidInputs) {
      const res = validateNavigationUrl(input);
      expect(res.ok, `Expected ${JSON.stringify(input)} to fail`).toBe(false);
    }
  });

  it('enforces explicit scheme on isAllowedNavigationUrl (used by will-navigate/setWindowOpenHandler)', () => {
    expect(isAllowedNavigationUrl('https://example.com')).toBe(true);
    expect(isAllowedNavigationUrl('http://localhost:3000')).toBe(true);
    expect(isAllowedNavigationUrl('localhost:5173')).toBe(false);
    expect(isAllowedNavigationUrl('192.168.1.10:3000')).toBe(false);
    expect(isAllowedNavigationUrl('intranet:8080')).toBe(false);
    expect(isAllowedNavigationUrl('example.com')).toBe(false);
    expect(isAllowedNavigationUrl('youtube')).toBe(false);
    expect(isAllowedNavigationUrl('https://example.com/path with spaces')).toBe(false);
    expect(isAllowedNavigationUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedNavigationUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('IPC Payload Validators (v1 + v2)', () => {
  describe('validateId', () => {
    it('accepts safe identifiers and rejects malformed ones', () => {
      expect(validateId('vp-a1b2c3')).toEqual({ ok: true, value: 'vp-a1b2c3' });
      expect(validateId('persist:default_1.0')).toEqual({
        ok: true,
        value: 'persist:default_1.0',
      });

      expect(validateId('')).toMatchObject({ ok: false });
      expect(validateId('   ')).toMatchObject({ ok: false });
      expect(validateId(42)).toMatchObject({ ok: false });
      expect(validateId('id\r\n')).toMatchObject({ ok: false });
      expect(validateId('../etc/passwd')).toMatchObject({ ok: false });
      expect(validateId('id with spaces')).toMatchObject({ ok: false });
      expect(validateId('id<script>')).toMatchObject({ ok: false });
      expect(validateId('a'.repeat(129))).toMatchObject({ ok: false });
    });
  });

  describe('validateProfileInput', () => {
    it('accepts valid persist and temp profile payloads', () => {
      expect(validateProfileInput({ name: '  QA Staging  ', kind: 'persist' })).toEqual({
        ok: true,
        value: { name: 'QA Staging', kind: 'persist', proxy: undefined },
      });
      expect(
        validateProfileInput({
          name: 'Pentest RAM',
          kind: 'temp',
          proxy: { mode: 'fixed_servers', proxyRules: 'http=127.0.0.1:8080' },
        }),
      ).toEqual({
        ok: true,
        value: {
          name: 'Pentest RAM',
          kind: 'temp',
          proxy: {
            mode: 'fixed_servers',
            proxyRules: 'http=127.0.0.1:8080',
            proxyBypassRules: undefined,
          },
        },
      });
    });

    it('rejects invalid profile payloads', () => {
      expect(validateProfileInput(null).ok).toBe(false);
      expect(validateProfileInput([]).ok).toBe(false);
      expect(validateProfileInput({ name: '', kind: 'persist' }).ok).toBe(false);
      expect(validateProfileInput({ name: 'a'.repeat(65), kind: 'persist' }).ok).toBe(false);
      expect(validateProfileInput({ name: 'Bad\nName', kind: 'persist' }).ok).toBe(false);
      expect(validateProfileInput({ name: 'Test', kind: 'ephemeral' }).ok).toBe(false);
      expect(
        validateProfileInput({
          name: 'BadProxy',
          kind: 'temp',
          proxy: { mode: 'fixed_servers', proxyRules: '' },
        }).ok,
      ).toBe(false);
    });
  });

  describe('validateProxyConfig', () => {
    it('accepts valid direct, system, fixed_servers, and pac_script configs', () => {
      expect(validateProxyConfig({ mode: 'direct' })).toEqual({
        ok: true,
        value: { mode: 'direct', proxyRules: undefined, proxyBypassRules: undefined },
      });
      expect(validateProxyConfig({ mode: 'system' })).toEqual({
        ok: true,
        value: { mode: 'system', proxyRules: undefined, proxyBypassRules: undefined },
      });
      expect(
        validateProxyConfig({
          mode: 'fixed_servers',
          proxyRules: 'http=127.0.0.1:8080;https=127.0.0.1:8080',
          proxyBypassRules: '<local>,*.internal',
        }),
      ).toEqual({
        ok: true,
        value: {
          mode: 'fixed_servers',
          proxyRules: 'http=127.0.0.1:8080;https=127.0.0.1:8080',
          proxyBypassRules: '<local>,*.internal',
        },
      });
      expect(
        validateProxyConfig({
          mode: 'pac_script',
          pacScript: 'http://localhost:8080/proxy.pac',
        }),
      ).toEqual({
        ok: true,
        value: {
          mode: 'pac_script',
          pacScript: 'http://localhost:8080/proxy.pac',
          proxyBypassRules: undefined,
        },
      });
    });

    it('rejects invalid proxy modes, non-string rules, control chars, and dangerous PAC URLs', () => {
      expect(validateProxyConfig(null).ok).toBe(false);
      expect(validateProxyConfig({ mode: 'auto_detect' }).ok).toBe(false);
      expect(validateProxyConfig({ mode: 'fixed_servers' }).ok).toBe(false);
      expect(
        validateProxyConfig({ mode: 'fixed_servers', proxyRules: { host: '127.0.0.1' } }).ok,
      ).toBe(false);
      expect(
        validateProxyConfig({
          mode: 'fixed_servers',
          proxyRules: '127.0.0.1:8080\r\nX-Injected: 1',
        }).ok,
      ).toBe(false);
      expect(
        validateProxyConfig({
          mode: 'fixed_servers',
          proxyRules: '127.0.0.1:8080\r\n',
        }).ok,
      ).toBe(false);
      expect(validateProxyConfig({ mode: 'pac_script' }).ok).toBe(false);
      expect(
        validateProxyConfig({
          mode: 'pac_script',
          pacScript: 'file:///etc/proxy.pac',
        }).ok,
      ).toBe(false);
      expect(
        validateProxyConfig({
          mode: 'pac_script',
          pacScript: 'javascript:alert(1)',
        }).ok,
      ).toBe(false);
    });
  });

  describe('validateCreateViewportInput & validateViewportBounds', () => {
    it('accepts standard/custom presets with v2 profileId & fluidMode, plus zoomFactor/emulateSlotSize bounds', () => {
      expect(
        validateCreateViewportInput({
          preset: 'custom',
          label: 'UltraWide',
          width: 1920,
          height: 1080,
          deviceScaleFactor: 2,
          mobile: false,
          hasTouch: false,
          initialUrl: 'localhost:3000',
          profileId: 'prof-1',
          fluidMode: false,
        }),
      ).toMatchObject({
        ok: true,
        value: {
          preset: 'custom',
          width: 1920,
          height: 1080,
          initialUrl: 'http://localhost:3000/',
          profileId: 'prof-1',
          fluidMode: false,
        },
      });

      const boundsRes = validateViewportBounds([
        {
          viewportId: 'vp-1',
          x: 10.4,
          y: 52.7,
          width: 390.2,
          height: 844.9,
          visible: true,
          zoomFactor: 0.75,
          emulateSlotSize: true,
        },
      ]);
      expect(boundsRes).toEqual({
        ok: true,
        value: [
          {
            viewportId: 'vp-1',
            x: 10,
            y: 53,
            width: 390,
            height: 845,
            visible: true,
            zoomFactor: 0.75,
            emulateSlotSize: true,
          },
        ],
      });
    });

    it('rejects invalid viewport inputs, out-of-range zoomFactor, and invalid emulateSlotSize', () => {
      expect(validateCreateViewportInput(null).ok).toBe(false);
      expect(validateCreateViewportInput({ preset: 'tv' }).ok).toBe(false);
      expect(validateCreateViewportInput({ preset: 'custom', width: 800 }).ok).toBe(false);
      expect(
        validateCreateViewportInput({ preset: 'custom', width: 50, height: 800 }).ok,
      ).toBe(false);
      expect(
        validateCreateViewportInput({
          preset: 'desktop',
          initialUrl: 'file:///etc/passwd',
        }).ok,
      ).toBe(false);
      expect(
        validateCreateViewportInput({
          preset: 'desktop',
          profileId: '../bad',
        }).ok,
      ).toBe(false);

      expect(validateViewportBounds('not-an-array').ok).toBe(false);
      expect(
        validateViewportBounds([
          {
            viewportId: 'vp-1',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            visible: true,
            zoomFactor: 5,
          },
        ]).ok,
      ).toBe(false);
      expect(
        validateViewportBounds([
          {
            viewportId: 'vp-1',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            visible: true,
            zoomFactor: 0.1,
          },
        ]).ok,
      ).toBe(false);
      expect(
        validateViewportBounds([
          {
            viewportId: 'vp-1',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            visible: true,
            emulateSlotSize: 'yes',
          },
        ]).ok,
      ).toBe(false);
    });
  });

  describe('validateMockRuleInput, validateMockRulePatch, move & import', () => {
    const validRule = {
      name: 'Mock Users API',
      matchType: 'substring',
      urlPattern: '/api/users',
      method: 'get',
      statusCode: 200,
      delayMs: 50,
      autoCors: true,
      responseHeaders: [{ name: 'X-Mock', value: 'true' }],
      responseBody: '{"users":[]}',
    };

    it('accepts valid mock rules (with autoCors), move, and import payloads', () => {
      const res = validateMockRuleInput(validRule);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.method).toBe('GET');
        expect(res.value.autoCors).toBe(true);
      }

      expect(validateMockMoveInput({ id: 'mock-1', direction: 'up' })).toEqual({
        ok: true,
        value: { id: 'mock-1', direction: 'up' },
      });
      expect(validateMockImportInput({ rawJson: '[]', mode: 'merge' })).toEqual({
        ok: true,
        value: { rawJson: '[]', mode: 'merge' },
      });
    });

    it('rejects malformed regex, non-boolean autoCors, bad headers, bad move, and bad import', () => {
      expect(validateMockRuleInput(null).ok).toBe(false);
      expect(validateMockRuleInput({ ...validRule, autoCors: 'yes' }).ok).toBe(false);
      expect(
        validateMockRuleInput({ ...validRule, matchType: 'regex', urlPattern: '([bad' }).ok,
      ).toBe(false);
      expect(validateMockRuleInput({ ...validRule, statusCode: 600 }).ok).toBe(false);
      expect(
        validateMockRuleInput({
          ...validRule,
          responseHeaders: [{ name: 'Bad:Header', value: '1' }],
        }).ok,
      ).toBe(false);
      expect(
        validateMockRulePatch({ id: 'rule-1', patch: { autoCors: 1 } }).ok,
      ).toBe(false);
      expect(validateMockMoveInput({ id: 'rule-1', direction: 'left' }).ok).toBe(false);
      expect(validateMockImportInput({ rawJson: '', mode: 'merge' }).ok).toBe(false);
      expect(validateMockImportInput({ rawJson: '[]', mode: 'overwrite' }).ok).toBe(false);
    });
  });

  describe('v2 validators (throttling, screenshot, replay, cookies, storage, bookmarks, export)', () => {
    it('validates network conditions, screenshot modes, and security export payloads', () => {
      expect(validateNetworkConditionPreset('fast-3g')).toEqual({
        ok: true,
        value: 'fast-3g',
      });
      expect(validateNetworkConditionPreset('offline')).toEqual({
        ok: true,
        value: 'offline',
      });
      expect(validateNetworkConditionPreset('5g').ok).toBe(false);

      expect(validateScreenshotMode('file')).toEqual({ ok: true, value: 'file' });
      expect(validateScreenshotMode('clipboard')).toEqual({ ok: true, value: 'clipboard' });
      expect(validateScreenshotMode('disk').ok).toBe(false);

      expect(
        validateSecurityExportInput({ viewportId: 'vp-1', format: 'markdown' }),
      ).toEqual({
        ok: true,
        value: { viewportId: 'vp-1', format: 'markdown' },
      });
      expect(
        validateSecurityExportInput({ viewportId: 'vp-1', format: 'pdf' }).ok,
      ).toBe(false);
    });

    it('validates replay request payloads and enforces URL allowlist on replay', () => {
      expect(
        validateReplayRequestInput({
          url: 'https://api.example.com/v1/orders',
          method: 'post',
          headers: [{ name: 'Content-Type', value: 'application/json' }],
          body: '{"id":1}',
          viewportId: 'vp-1',
        }),
      ).toMatchObject({
        ok: true,
        value: {
          url: 'https://api.example.com/v1/orders',
          method: 'POST',
          viewportId: 'vp-1',
        },
      });

      expect(
        validateReplayRequestInput({ url: 'file:///etc/passwd', method: 'GET' }).ok,
      ).toBe(false);
      expect(
        validateReplayRequestInput({ url: 'https://example.com', method: 'TRACE' }).ok,
      ).toBe(false);
      expect(
        validateReplayRequestInput({
          url: 'https://example.com',
          method: 'POST',
          body: 123,
        }).ok,
      ).toBe(false);
    });

    it('validates cookie, web storage, and bookmark payloads strictly', () => {
      expect(
        validateSetCookieInput({
          url: 'https://example.com',
          name: 'sid',
          value: 'abc123',
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
        }),
      ).toMatchObject({
        ok: true,
        value: {
          url: 'https://example.com/',
          name: 'sid',
          sameSite: 'lax',
        },
      });
      expect(
        validateSetCookieInput({
          url: 'javascript:alert(1)',
          name: 'sid',
          value: '1',
        }).ok,
      ).toBe(false);
      expect(
        validateSetCookieInput({
          url: 'https://example.com',
          name: 'bad;name',
          value: '1',
        }).ok,
      ).toBe(false);

      expect(
        validateRemoveCookieInput({
          profileId: 'default',
          url: 'https://example.com',
          name: 'sid',
        }).ok,
      ).toBe(true);
      expect(
        validateRemoveCookieInput({
          profileId: 'default',
          url: 'file:///etc/passwd',
          name: 'sid',
        }).ok,
      ).toBe(false);

      expect(validateWebStorageKind('local')).toEqual({ ok: true, value: 'local' });
      expect(validateWebStorageKind('session')).toEqual({ ok: true, value: 'session' });
      expect(validateWebStorageKind('indexeddb').ok).toBe(false);

      expect(
        validateWebStorageSetInput({
          viewportId: 'vp-1',
          kind: 'local',
          key: 'theme',
          value: 'dark',
        }).ok,
      ).toBe(true);
      expect(
        validateWebStorageSetInput({
          viewportId: 'vp-1',
          kind: 'local',
          key: '',
          value: 'dark',
        }).ok,
      ).toBe(false);
      expect(
        validateWebStorageRemoveInput({
          viewportId: 'vp-1',
          kind: 'session',
          key: 'token',
        }).ok,
      ).toBe(true);

      expect(
        validateBookmarkInput({
          label: 'Local App',
          url: 'localhost:3000',
          desc: 'Dev Server',
        }),
      ).toEqual({
        ok: true,
        value: {
          label: 'Local App',
          url: 'http://localhost:3000/',
          desc: 'Dev Server',
        },
      });
      expect(
        validateBookmarkInput({
          label: 'Evil',
          url: 'javascript:alert(1)',
        }).ok,
      ).toBe(false);
      expect(
        validateBookmarkInput({
          label: 'Teltech Ledger',
          url: 'https://ledger.teltech.com.br/',
          faviconUrl: 'https://ledger.teltech.com.br/favicon.ico',
          sourceViewportId: 'vp-1',
        }),
      ).toEqual({
        ok: true,
        value: {
          label: 'Teltech Ledger',
          url: 'https://ledger.teltech.com.br/',
          faviconUrl: 'https://ledger.teltech.com.br/favicon.ico',
          sourceViewportId: 'vp-1',
        },
      });
      expect(
        validateBookmarkInput({
          label: 'Bad Favicon',
          url: 'https://example.com/',
          faviconUrl: 'file:///etc/passwd',
        }).ok,
      ).toBe(false);
    });
  });

  describe('validateJwtInput & IPC_CHANNELS', () => {
    it('validates JWT input string bounds and types', () => {
      expect(validateJwtInput('aaa.bbb.ccc')).toEqual({
        ok: true,
        value: 'aaa.bbb.ccc',
      });
      expect(validateJwtInput('')).toMatchObject({ ok: false });
      expect(validateJwtInput('   ')).toMatchObject({ ok: false });
      expect(validateJwtInput(null)).toMatchObject({ ok: false });
      expect(validateJwtInput('a'.repeat(16385))).toMatchObject({ ok: false });
    });

    it('validates tab creation payloads (validateCreateTabInput)', () => {
      expect(validateCreateTabInput(undefined)).toEqual({ ok: true, value: {} });
      expect(validateCreateTabInput(null)).toEqual({ ok: true, value: {} });
      expect(validateCreateTabInput({})).toEqual({ ok: true, value: {} });
      expect(
        validateCreateTabInput({
          url: 'google.com',
          profileId: 'default',
          preset: 'mobile',
        }),
      ).toEqual({
        ok: true,
        value: {
          url: 'https://google.com/',
          profileId: 'default',
          preset: 'mobile',
        },
      });
      expect(
        validateCreateTabInput({
          url: '192.168.1.50:3000/dashboard',
        }),
      ).toEqual({
        ok: true,
        value: {
          url: 'http://192.168.1.50:3000/dashboard',
        },
      });

      expect(validateCreateTabInput('not-an-object').ok).toBe(false);
      expect(validateCreateTabInput([]).ok).toBe(false);
      expect(validateCreateTabInput({ url: 'file:///etc/passwd' }).ok).toBe(false);
      expect(validateCreateTabInput({ url: 'javascript:alert(1)' }).ok).toBe(false);
      expect(validateCreateTabInput({ profileId: '../escape' }).ok).toBe(false);
      expect(validateCreateTabInput({ preset: 'ultrawide' }).ok).toBe(false);
    });

    it('builds search URLs and clean native Chromium User-Agent strings (v2.3)', () => {
      expect(buildSearchUrl('  react hooks & state  ', 'google')).toBe(
        'https://www.google.com/search?q=react%20hooks%20%26%20state',
      );
      expect(buildSearchUrl('web security', 'duckduckgo')).toBe(
        'https://duckduckgo.com/?q=web%20security',
      );
      expect(buildSearchUrl('node 24', 'bing')).toBe(
        'https://www.bing.com/search?q=node%2024',
      );
      expect(buildSearchUrl('vite 8', 'brave')).toBe(
        'https://search.brave.com/search?q=vite%208',
      );

      // Strip Electron/ and naveasy/ while preserving exact live Chrome version
      const rawElectronUa =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) naveasy/0.1.0 Chrome/146.0.7680.15 Electron/45.5.0 Safari/537.36';
      const cleaned = buildNativeDesktopUserAgent(rawElectronUa, '146.0.7680.15');
      expect(cleaned).not.toMatch(/Electron\//i);
      expect(cleaned).not.toMatch(/naveasy\//i);
      expect(cleaned).toContain('Chrome/146.0.7680.15');
      expect(cleaned).toContain('Safari/537.36');

      // Fallback without raw UA still builds a valid Chrome UA
      const fallbackUa = buildNativeDesktopUserAgent(undefined, '147.0.1.2');
      expect(fallbackUa).toContain('Chrome/147.0.1.2');
      expect(fallbackUa).not.toMatch(/Electron\//i);

      // Malformed chromeVersion falls back safely without injection
      const safeUa = buildNativeDesktopUserAgent(undefined, '147.0\r\nEvil');
      expect(safeUa).toContain('Chrome/136.0.0.0');
      expect(safeUa).not.toContain('Evil');
    });

    it('validates v2.3 search engine, omnibox, history, and preferences IPC payloads', () => {
      expect(validateSearchEngineId('google')).toEqual({ ok: true, value: 'google' });
      expect(validateSearchEngineId('duckduckgo')).toEqual({ ok: true, value: 'duckduckgo' });
      expect(validateSearchEngineId('bing')).toEqual({ ok: true, value: 'bing' });
      expect(validateSearchEngineId('brave')).toEqual({ ok: true, value: 'brave' });
      expect(validateSearchEngineId('yahoo').ok).toBe(false);
      expect(validateSearchEngineId('').ok).toBe(false);
      expect(validateSearchEngineId(null).ok).toBe(false);

      expect(validateOmniboxQuery('  react docs  ')).toEqual({
        ok: true,
        value: { query: 'react docs' },
      });
      expect(
        validateOmniboxQuery({ query: 'github', profileId: 'default' }),
      ).toEqual({
        ok: true,
        value: { query: 'github', profileId: 'default' },
      });
      expect(validateOmniboxQuery('bad\r\nquery').ok).toBe(false);
      expect(validateOmniboxQuery('a'.repeat(513)).ok).toBe(false);
      expect(
        validateOmniboxQuery({ query: 'ok', profileId: '../escape' }).ok,
      ).toBe(false);
      expect(validateOmniboxQuery(123).ok).toBe(false);

      expect(validateHistoryQuery(undefined)).toEqual({ ok: true, value: {} });
      expect(
        validateHistoryQuery({
          profileId: 'default',
          query: 'example',
          limit: 50,
        }),
      ).toEqual({
        ok: true,
        value: { profileId: 'default', query: 'example', limit: 50 },
      });
      expect(validateHistoryQuery('not-an-object').ok).toBe(false);
      expect(validateHistoryQuery({ limit: 0 }).ok).toBe(false);
      expect(validateHistoryQuery({ limit: 501 }).ok).toBe(false);
      expect(validateHistoryQuery({ query: 'bad\u0000' }).ok).toBe(false);
      expect(validateHistoryQuery({ query: 'x'.repeat(257) }).ok).toBe(false);
      expect(validateHistoryQuery({ profileId: '../bad' }).ok).toBe(false);

      expect(
        validatePreferencesPatch({
          splashEnabled: false,
          splashSound: true,
          theme: 'light',
        }),
      ).toEqual({
        ok: true,
        value: { splashEnabled: false, splashSound: true, theme: 'light' },
      });
      expect(validatePreferencesPatch({ theme: 'dark' })).toEqual({
        ok: true,
        value: { theme: 'dark' },
      });
      expect(validatePreferencesPatch({}).ok).toBe(false);
      expect(validatePreferencesPatch({ unknownKey: true }).ok).toBe(false);
      expect(validatePreferencesPatch({ splashEnabled: 'yes' }).ok).toBe(false);
      expect(validatePreferencesPatch({ theme: 'neon' }).ok).toBe(false);
    });

    it('uses unique, strictly namespaced IPC channel identifiers', () => {
      const channels = Object.values(IPC_CHANNELS);
      expect(new Set(channels).size).toBe(channels.length);
      expect(IPC_CHANNELS.WINDOW_MINIMIZE).toBe('naveasy:window:minimize');
      expect(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE).toBe('naveasy:window:toggle-maximize');
      expect(IPC_CHANNELS.WINDOW_CLOSE).toBe('naveasy:window:close');
      expect(IPC_CHANNELS.WINDOW_GET_STATE).toBe('naveasy:window:get-state');
      expect(IPC_CHANNELS.EVENT_WINDOW_STATE).toBe('naveasy:event:window-state');
      expect(IPC_CHANNELS.TAB_CREATE).toBe('naveasy:tab:create');
      expect(IPC_CHANNELS.TAB_SWITCH).toBe('naveasy:tab:switch');
      expect(IPC_CHANNELS.TAB_CLOSE).toBe('naveasy:tab:close');
      expect(IPC_CHANNELS.TAB_DUPLICATE).toBe('naveasy:tab:duplicate');
      expect(IPC_CHANNELS.SETTINGS_SET_SEARCH_ENGINE).toBe('naveasy:settings:set-search-engine');
      expect(IPC_CHANNELS.OMNIBOX_SUGGEST).toBe('naveasy:omnibox:suggest');
      expect(IPC_CHANNELS.HISTORY_LIST).toBe('naveasy:history:list');
      expect(IPC_CHANNELS.HISTORY_CLEAR).toBe('naveasy:history:clear');
      expect(IPC_CHANNELS.HISTORY_REMOVE).toBe('naveasy:history:remove');
      expect(IPC_CHANNELS.DOWNLOAD_LIST).toBe('naveasy:download:list');
      expect(IPC_CHANNELS.DOWNLOAD_CANCEL).toBe('naveasy:download:cancel');
      expect(IPC_CHANNELS.DOWNLOAD_SHOW_IN_FOLDER).toBe('naveasy:download:show-in-folder');
      expect(IPC_CHANNELS.DOWNLOAD_CLEAR).toBe('naveasy:download:clear');
      expect(IPC_CHANNELS.EVENT_SETTINGS_CHANGED).toBe('naveasy:event:settings-changed');
      expect(IPC_CHANNELS.EVENT_HISTORY_CHANGED).toBe('naveasy:event:history-changed');
      expect(IPC_CHANNELS.EVENT_DOWNLOADS_CHANGED).toBe('naveasy:event:downloads-changed');
      expect(IPC_CHANNELS.EVENT_SPLASH_PLAY).toBe('naveasy:event:splash-play');
      expect(IPC_CHANNELS.EVENT_SPLASH_MAIN_READY).toBe('naveasy:event:splash-main-ready');
      expect(IPC_CHANNELS.UPDATE_GET_STATE).toBe('naveasy:update:get-state');
      expect(IPC_CHANNELS.UPDATE_CHECK).toBe('naveasy:update:check');
      expect(IPC_CHANNELS.UPDATE_DOWNLOAD).toBe('naveasy:update:download');
      expect(IPC_CHANNELS.UPDATE_INSTALL).toBe('naveasy:update:install');
      expect(IPC_CHANNELS.EVENT_UPDATE_STATE).toBe('naveasy:event:update-state');
      expect(IPC_CHANNELS.PASSWORDS_GET_VAULT).toBe('naveasy:passwords:get-vault');
      expect(IPC_CHANNELS.EVENT_PASSWORDS_CHANGED).toBe('naveasy:event:passwords-changed');
      expect(IPC_CHANNELS.EVENT_PASSWORD_PROMPT).toBe('naveasy:event:password-prompt');
      for (const channel of channels) {
        expect(channel.startsWith('naveasy:')).toBe(true);
      }
    });

    it('validates password manager payloads and protected auth / Client Hints helpers', () => {
      expect(
        validateCreatePasswordInput({
          url: 'github.com/login',
          username: 'dev@teltech.com',
          password: 'MyStrongPassword!1',
          siteName: 'GitHub',
          note: 'Prod account',
        }),
      ).toMatchObject({
        ok: true,
        value: {
          url: 'https://github.com/login',
          username: 'dev@teltech.com',
          password: 'MyStrongPassword!1',
          siteName: 'GitHub',
        },
      });
      expect(
        validateCreatePasswordInput({
          url: 'javascript:alert(1)',
          username: 'a',
          password: 'b',
        }).ok,
      ).toBe(false);
      expect(
        validateCreatePasswordInput({
          url: 'https://example.com',
          username: 'a',
          password: '',
        }).ok,
      ).toBe(false);

      expect(
        validateUpdatePasswordInput({
          id: 'pw-1234',
          username: 'updated@teltech.com',
          password: 'NewPassword#2',
        }).ok,
      ).toBe(true);
      expect(
        validateUpdatePasswordInput({ id: '../bad', password: 'abc' }).ok,
      ).toBe(false);

      expect(validatePasswordSettingsPatch({ offerToSave: false })).toEqual({
        ok: true,
        value: { offerToSave: false },
      });
      expect(validatePasswordSettingsPatch({}).ok).toBe(false);
      expect(validatePasswordSettingsPatch({ offerToSave: 'yes' }).ok).toBe(false);

      expect(
        validatePasswordPromptResolution({
          promptId: 'pwp-123',
          action: 'save',
          username: 'user@test.com',
          password: 'pw',
        }).ok,
      ).toBe(true);
      expect(
        validatePasswordPromptResolution({
          promptId: 'pwp-123',
          action: 'hack',
        }).ok,
      ).toBe(false);

      expect(
        validatePasswordImportCsvInput({
          csvText: 'name,url,username,password\nSite,https://a.com,u,p',
        }).ok,
      ).toBe(true);
      expect(validatePasswordImportCsvInput({ csvText: '   ' }).ok).toBe(false);

      // Auth protection & Client Hints helpers
      expect(isProtectedAuthUrl('https://accounts.google.com/v3/signin')).toBe(true);
      expect(isProtectedAuthUrl('https://login.microsoftonline.com/common')).toBe(true);
      expect(isProtectedAuthUrl('https://www.youtube.com/')).toBe(false);
      expect(isProtectedAuthUrl('http://localhost:3000/login')).toBe(false);

      expect(isOAuthPopupUrl('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true);
      expect(isOAuthPopupUrl('https://app.example.com/login/oauth/authorize')).toBe(true);
      expect(isOAuthPopupUrl('https://example.com/docs')).toBe(false);

      const reduced = buildReducedChromeUserAgent('156.0.8078.109', 'win32');
      expect(reduced).toContain('Chrome/156.0.0.0');
      expect(reduced).not.toMatch(/Electron\//i);

      const hints = buildChromeClientHintsHeaders('156.0.8078.109', 'win32');
      expect(hints.secChUa).toContain('"Google Chrome";v="156"');
      expect(hints.secChUa).toContain('"Chromium";v="156"');
      expect(hints.secChUaFullVersionList).toContain('"156.0.8078.109"');
      expect(hints.secChUaPlatform).toBe('"Windows"');
    });
  });
});
