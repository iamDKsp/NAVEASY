# Regras do Projeto — NavEasy (by Teltech)

## Regra Obrigatória de Versionamento, Git e Release Automática

Este repositório (`git@github.com:iamDKsp/NAVEASY.git`, branch `main`, **público**) distribui o aplicativo desktop **NavEasy** para a equipe com **atualização automática** via `electron-updater` + **GitHub Releases** (`.github/workflows/release.yml`).

### Sempre que atualizar o aplicativo NavEasy

Ao concluir qualquer alteração no código, visual, configuração de build ou dependências do app desktop (`src/`, `build/`, `electron-builder.yml`, `electron.vite.config.ts`, `package.json`), você **DEVE** publicar uma nova versão no Git seguindo exatamente esta ordem:

1. **Preservar o Auto-Update no `electron-builder.yml`:**
   - Garantir que o bloco `publish` (`provider: github`, `owner: iamDKsp`, `repo: NAVEASY`, `releaseType: release`) e `nsis.differentialPackage: true` continuem presentes.
2. **Validar antes de publicar:**
   ```bash
   npm run typecheck && npm test && npm run build
   ```
   - Rodar também `npm run test:e2e` sempre que alterar processo `main`, preload/IPC, layout/viewports, splash, web apps ou acesso remoto.
3. **Conferir segurança (repositório público):**
   - Verificar `git status` e `git diff` para garantir que nenhum segredo, senha, token ou arquivo `.env` seja commitado.
4. **Commitar as alterações em `main`:**
   ```bash
   git add <arquivos>
   git commit -m "<tipo>: <resumo claro da alteração>"
   ```
5. **Incrementar a versão com `npm version` (cria commit + tag `vX.Y.Z` sincronizados):**
   - Correções / ajustes pequenos: `npm version patch` (ex: `0.1.0` → `0.1.1`)
   - Novos recursos: `npm version minor` (ex: `0.1.0` → `0.2.0`)
   - Mudanças maiores / breaking: `npm version major` (ex: `0.1.0` → `1.0.0`)
6. **Subir commit e tag via SSH para disparar o GitHub Actions:**
   ```bash
   git push origin main --follow-tags
   ```
   - O envio da tag `v*` dispara automaticamente `.github/workflows/release.yml`, que compila o instalador Windows (`.exe`), o `.blockmap` e o `latest.yml` e publica a Release no GitHub — fazendo o NavEasy instalado atualizar automaticamente na máquina da equipe.

### Restrições e Exceções

- **Nunca criar tag `vX.Y.Z` manualmente divergente do `package.json`:** o workflow valida `v<package.json.version> == tag`. Use sempre `npm version patch|minor|major`.
- **Nunca usar `--publish always` localmente sem pedido explícito:** o build oficial de distribuição roda no GitHub Actions. Localmente use `npm run dist` (`--publish never`) apenas para inspeção.
- **Exceção (sem nova release do `.exe`):** alterações estritamente de documentação/regras (`README.md`, `AGENTS.md`) ou serviços isolados de servidor (`remote-relay/`, `remote-turn/`) que não modifiquem o aplicativo Electron devem ser commitadas e enviadas apenas com `git push origin main` (sem rodar `npm version`), salvo instrução explícita do usuário.
