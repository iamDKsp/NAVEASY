# NavEasy

Navegador desktop moderno para **desenvolvimento web, testes responsivos lado a lado, inspeção de APIs/JWT/Console/Storage, mock persistente de requisições HTTPS/HTTP com Auto-CORS e auditoria avançada de segurança**, construído com **Electron + TypeScript + Vite + React + Tailwind CSS**.

---

## Principais Recursos (v2.7)

- **Identidade Visual Dual-Theme (Escuro B + Claro D) & Interface Limpa (v2.4)**:
  - Alternância ao vivo e persistida entre **Escuro — Ardósia & Cobalto** (`#111317` / `#181B20` / `#4B8BF5`) e **Claro — Papel & Tinta** (`#F6F5F1` / `#FFFFFF` / `#1D4ED8`) via tokens CSS (Tailwind v4 `@theme inline`), monograma próprio **"N"** (`BrandMark`), Splash Screen editorial sincronizada ao tema e menu agrupado `Telas`.
- **Modo Foco & Containers Arrastáveis, Moldáveis e Magnéticos (v2.5)**:
  - Seta discreta (`14px`) entre o menu superior e o palco (`Ctrl+Shift+H`) recolhe/expande suavemente a barra superior e rodapé para tela cheia limpa.
  - Containers de sites podem ser arrastados livremente, redimensionados pelas bordas/canto e encaixados com snapping magnético (`viewportLayout.ts`, guias Cobalto, `Alt` para movimento livre) + presets `Lado a lado`, `Empilhar`, `Grade` e `Reencaixar`.
- **Instalar Site como App — Windows Nativo (v2.6)**:
  - Instale qualquer site `http(s)` como aplicativo dedicado (botão na barra de endereço ou menu `N` → **Aplicativos Web**), gerando `.ico` automático, atalhos `.lnk` na Área de Trabalho e Menu Iniciar (`NavEasy Apps`), `AppUserModelId` próprio na barra de tarefas, inicialização direta `--app-id=` e perfil/sessão isolada por app.
- **NavEasy Remote — Acesso Remoto do PC Inteiro + Dois Mouses Independentes & Modo Paralelo (v2.6 / v2.7)**:
  - Controle remoto direto sem aprovação manual na tela, protegido por **ID fixo de 9 dígitos + Senha Pessoal** (`PBKDF2-SHA256` 120k iterações + desafio-resposta `HMAC-SHA256` com nonce único e bloqueio anti-força-bruta 5 falhas/60s) e streaming **WebRTC criptografado (DTLS/SRTP)**.
  - **2º Mouse Independente no Desktop (`remoteCursorOverlay.ts`, `win32Input.ts`)**: exibe uma 2ª setinha Cobalto (*"Remoto"*) sem puxar o mouse físico do anfitrião ao mover/rolar (`WindowFromPoint` + `PostMessage WM_MOUSEWHEEL`) e devolve o cursor em `< 1 ms` após clicar.
  - **Modo Paralelo 100% Independente (`remoteParallelSurface.ts`)**: alterne para **`⚡ Navegador Paralelo (2º plano)`** (browser Chromium offscreen invisível) ou qualquer **Aba / App Web aberto no NavEasy** com injeção direta via **CDP (`Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`)** — 2 mouses e 2 teclados simultâneos sem tocar no mouse nem no foco do Windows.
  - **Servidor Relay & Cliente Web Zero-Dependências (`remote-relay/`)**: pronto para deploy via Docker/Railway (acessível de outro NavEasy, navegador ou celular via `?id=<deviceId>`) + **Servidor Local LAN** embutido (`localRelay.ts`) para Wi-Fi offline.
- **Navegação Multi-Abas Real + Telas Responsivas Lado a Lado (`WebContentsView`)**:
  - **Abas reais (`TabBar`)** no estilo Chrome/Brave com favicon, título, spinner de carregamento, contador de telas por aba, duplicação de aba, abertura automática de links `target="_blank"` em nova aba e atalhos globais (`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+1..9`).
  - Presets nativos por aba para Mobile (`390×844`, touch), Tablet (`768×1024`, touch), Desktop (`1440×900`) e tamanhos customizados com dimensionamento exato via `WebContentsView` bounds + `webContents.setZoomFactor(scale)` (zero cortes em monitores HiDPI/150% DPI!).
  - **Modo Fluido** padrão na tela Desktop única com botão para travar em `1440×900` fixo + **Stage Zoom (`Auto-Fit`, `50%`, `75%`, `100%`)**, rotação **Portrait ↔ Landscape**, edição in-place de presets, **Sync URL**, **Sync Scroll**, **Screenshots** (PNG ou clipboard) e DevTools destacado por tela.
  - **Experiência Completa de Navegação Diária (v2.3)**:
    - **Barra de Busca na Nova Aba + Multi-Buscador Persistente**: pesquise na web com **Google**, **DuckDuckGo**, **Bing** ou **Brave** diretamente da Nova Aba ou da barra de endereço.
    - **Omnibox com Autocomplete ao Vivo**: sugestões em tempo real combinando Favoritos, Histórico isolado do perfil ativo e autocomplete remoto via sessão isolada (sem vazar histórico entre perfis).
    - **Histórico Isolado & Gerenciador de Downloads Real**: histórico persistido em JSON apenas para perfis `persist:` (perfis efêmeros `temp:` mantêm histórico estritamente em RAM) + gerenciador completo de downloads (`will-download`) com barra de progresso, cancelar e abrir pasta.
    - **User-Agent Chromium Nativo**: Desktop utiliza a versão real `Chrome/<versão>` sem o token `Electron/`, garantindo compatibilidade plena com sites modernos.
    - **Animação de Inicialização estilo Opera GX (Splash Flutuante Transparente)**: janela dedicada frameless/transparente (`sandbox: true`, `contextIsolation: true`, preload isolado `splash.ts`) com bússola animada, ondas de choque, partículas 60fps e sintetizador Web Audio API opcional — gerenciada em 1 clique pelo menu do ícone NavEasy na titlebar (ativar/desativar intro, som e botão *"Rever animação agora"*), com skip instantâneo (`Esc`/clique) e flag `--no-splash` / `NAVEASY_DISABLE_SPLASH=1`.
  - **Barra de Endereço Inteligente & Foco Automático**: normaliza domínios sem protocolo (`google.com` → `https://google.com`), typos (`https:google.com`), IPv4/hosts locais (`192.168.1.10:3000`, `intranet:8080`, `localhost:3000` → `http://...`) e buscas livres no buscador escolhido, mantendo 100% bloqueados todos os esquemas perigosos (`file:`, `javascript:`, `data:`, `chrome:`, `devtools:`, `about:`, `vbscript:`). Clicar em qualquer tela sincroniza o foco automaticamente e todos os atalhos (`Ctrl+L`, `Ctrl+R`/`F5`, `Alt+←/→`, `F12`/`Ctrl+Shift+I`, `Ctrl+Shift+D`, `Ctrl+=`/`-`/`0`) funcionam dentro das páginas.
- **Multi-Perfil Realmente Isolado (Global e Por Tela)**:
  - Perfis **Persistentes** (`persist:<id>`) e **Efêmeros em RAM** (`temp:<id>`, sem prefixo `persist:`), com proxy independente (`session.setProxy` aguardado antes da primeira requisição) e troca de perfil **individual por tela** para testar múltiplas contas/RBAC lado a lado.
- **Inspeção de APIs, Replay, Export HAR, Throttling & JWT Seguro**:
  - Captura em tempo real via CDP (`Network.*`) com **batching de 50ms** para alta fluidez.
  - **Throttling CDP (`Online`, `Fast 3G`, `Slow 3G`, `Offline`)** e toggle **Disable Cache**.
  - **Copiar cURL**, **Copiar `fetch()`**, **Replay / Editar & Reenviar** (usando a sessão/cookies/proxy isolados do perfil) e **Exportar HAR 1.2**.
  - Decodificação local segura de JWTs (`signatureVerified: false`, `exp`/`iat`/`nbf`, alerta crítico para `alg: "none"`).
- **Mocks Persistentes de HTTPS/HTTP via CDP `Fetch` (Sem Certificado CA)**:
  - Interceptação direta no Chromium (`Fetch.requestPaused` → `Fetch.fulfillRequest`) salva em JSON (`userData/naveasy-mocks.json`), com **Auto-CORS** (headers CORS automáticos + resposta `204` para preflight `OPTIONS`), prioridade reordenável (↑/↓), filtro por tela/perfil e **Importar / Exportar JSON**.
- **Auditoria Avançada de Segurança (TLS, Headers Modernos & APIs)**:
  - Nota `0–100` e conceito `A–F` avaliando **TLS & Certificado** (`securityDetails`, protocolo < TLS 1.2, expiração < 15 dias), `CSP`, `HSTS`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`, `CORP`, vazamento de stack (`Server`/`X-Powered-By`), **CORS/Cookies em chamadas de API (XHR/Fetch)**, **Mixed Content** (ativo/passivo), flags de cookies e contexto local (`localhost`).
  - Exportação do relatório em **Markdown** ou **JSON**.
- **Console Unificado, Gerenciador de Cookies/Storage & Favoritos**:
  - Aba **Console** agregando logs e exceções (`Runtime.*` / `Log.*`) de todas as telas.
  - Aba **Storage** com edição ao vivo de **Cookies** da partition e **localStorage / sessionStorage** da tela ativa.
  - **Favoritos** persistentes na tela inicial + normalização inteligente de domínios (`example.com` → `https://example.com`, `localhost:3000` → `http://localhost:3000`).
- **Segurança Hardened no Electron**:
  - Uso exclusivo de `WebContentsView` (zero `BrowserView` ou `<webview>`), `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, zero `preload` em abas de navegação, validação de sender (`event.sender` + `mainFrame`) e payload em todos os canais IPC, allowlist estrita de esquemas (`http://`, `https://`), bloqueio total de `file://`, `javascript:`, `data:`, `chrome:`, `devtools:`, `about:`, `vbscript:` e suspensão automática das views nativas ao abrir overlays/dropdowns ou redimensionar o Inspetor.

---

## Arquitetura

```text
src/
├── shared/
│   ├── types.ts            # Contratos de domínio (Viewports, Profiles, Network, Console, Storage, Security, Mock, CDP)
│   ├── ipc.ts              # Canais IPC, allowlist de URLs, validadores runtime e API window.naveasy
│   └── networkExport.ts    # Geradores puros de cURL, fetch(), HAR 1.2 e Markdown de auditoria
├── main/
│   ├── index.ts                # Processo principal, BrowserWindow hardened, atalhos globais, bookmarks, replay e IPC
│   ├── sessionManager.ts       # Isolamento persist:/temp:, ensureSessionReady (proxy), cookies, histórico e JSON
│   ├── viewportManager.ts      # WebContentsView, foco/atalhos, Fluid Mode/Zoom, Rotate, Sync Scroll, Screenshot e Storage
│   ├── cdpNetwork.ts           # Debugger CDP 1.3 compartilhado, batching 50ms, Throttling, Console, TLS e auditoria
│   ├── securityAuditor.ts      # Motor puro de auditoria HTTP/TLS/APIs/cookies/mixed content e decodeJwtSafe
│   ├── mockEngine.ts           # Motor puro de mocks persistentes, Auto-CORS/OPTIONS, prioridade e Import/Export JSON
│   ├── preferencesStore.ts     # Preferências persistidas (tema Escuro/Claro, splash e som)
│   ├── webAppManager.ts        # Instalar Site como App (.ico, atalhos .lnk Windows, AppUserModelId, --app-id=)
│   ├── remoteManager.ts        # NavEasy Remote (ID 9 dígitos, PBKDF2+HMAC zero-knowledge, lockout e peers salvos)
│   ├── win32Input.ts           # Helper Win32 SendInput + Cursor Independente (ID/IU/IW, Per-Monitor DPI)
│   ├── remoteCursorOverlay.ts  # Overlay transparente click-through do 2º cursor Cobalto multi-monitor
│   ├── remoteParallelSurface.ts# Modo Paralelo via CDP (Navegador offscreen em 2º plano + Abas/Apps abertos)
│   └── localRelay.ts           # Servidor WebSocket LAN embutido para acesso remoto offline na mesma rede
├── preload/
│   ├── index.ts                # Ponte mínima via contextBridge (apenas para a janela principal)
│   └── splash.ts               # Preload isolado da janela Splash (sem chunks compartilhados)
└── renderer/                   # Interface React + Tailwind v4 (TabBar, TopBar, ViewportStage, InspectorPanel, Modals, Remote)
remote-relay/                   # Micro-serviço Node.js zero-dependências (WS relay + Cliente Web responsivo p/ Railway/Docker)
tests/                          # Suíte unitária Vitest (9 suítes / 88 testes)
scripts/e2e-smoke.mjs           # Smoke test E2E real no Electron 45
```

---

## Pré-requisitos

- **Node.js** 20+ (testado em Node v24)
- **npm** 10+

---

## Como Executar

```bash
# 1. Instalar dependências
npm install

# 2. Executar em modo de desenvolvimento (HMR no renderer + Electron)
npm run dev
```

## Testes, Typecheck, E2E e Build

```bash
# Checagem estrita de tipos (main, preload, shared, renderer e tests)
npm run typecheck

# Executar suíte de testes unitários (Vitest)
npm test

# Build de produção (main, preload e renderer em out/)
npm run build

# Executar smoke test E2E real no Electron 45 contra servidor HTTP local
npm run test:e2e

# Empacotar diretório unpacked para inspeção rápida (electron-builder --dir)
npm run pack

# Gerar instalador/pacote de distribuição final em release/ (local, sem publicar)
npm run dist

# Compilar o instalador online customizado Teltech (release/NavEasy-Setup.exe, ~1 MB)
npm run build:installer
```

---

## Distribuição e Atualização Automática (GitHub Releases)

O NavEasy utiliza **`electron-updater` + GitHub Releases** (`iamDKsp/NAVEASY`) com workflow automatizado em `.github/workflows/release.yml`:

- **Instalação inicial (equipe — recomendado):** baixe e execute **`NavEasy-Setup.exe`** (~1 MB, visual frameless Teltech WebView2) na aba **Releases** do GitHub. Ele consulta automaticamente a última release, valida o hash `SHA-512` em `latest.yml` e executa a instalação silenciosa do pacote oficial.
- **Instalador offline / auto-update:** `NavEasy-<versão>-win-x64.exe`, `.blockmap` e `latest.yml` continuam publicados em cada release para instalação offline e atualizações diferenciais automáticas via `electron-updater`.
- **Auto-update automático:** o app instalado verifica atualizações silenciosamente ao abrir e a cada 4 horas (ou sob demanda no menu **N → Verificar atualizações**), baixa apenas o delta via `.blockmap`, valida o `SHA-512` do `latest.yml` e oferece o botão **Reiniciar e atualizar** (ou aplica automaticamente ao fechar).
- **Como publicar uma nova versão:**

```bash
# 1. Garanta que tudo está commitado e limpo no git
git status

# 2. Incremente a versão (patch: 0.1.0 -> 0.1.1 | minor: 0.2.0 | major: 1.0.0)
#    O npm atualiza package.json, cria o commit e a tag vX.Y.Z automaticamente
npm version patch

# 3. Envie o commit e a tag para o GitHub — o GitHub Actions compila e publica o .exe + latest.yml
git push origin main --follow-tags
```

---

## Como Atualizar o Chromium / Electron no Futuro

O NavEasy foi arquitetado para **zero compilação de Chromium**: todo o motor de renderização, rede e Chrome DevTools Protocol vem diretamente do pacote npm `electron`, sem addons nativos.

Para atualizar o Chromium para a versão mais recente:

1. Atualize apenas a dependência `electron` no `package.json`:
   ```bash
   npm install --save-dev electron@latest
   ```
2. Valide tipos, testes unitários, build e smoke E2E:
   ```bash
   npm run typecheck && npm test && npm run build && npm run test:e2e
   ```
3. Gere o novo pacote de distribuição (quando desejar publicar):
   ```bash
   npm run dist
   ```
