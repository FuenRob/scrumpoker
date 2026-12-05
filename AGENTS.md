# Scrum Poker — Reglas del Proyecto

## Stack y estilo
- Proyecto ESM (`"type": "module"`) con `pnpm@11.22.0`, TypeScript `~6.0.3` y Node.js `26.x`.
- Frontend: React 19 + Tailwind CSS v4 (`@tailwindcss/vite`) + Vite 8.
- Backend: Express 5 + Socket.IO (puerto 3001 en producción/dev).
- Mantén el enfoque *zero bloat*: no añadas frameworks de test (Jest, Vitest, Playwright), ESLint, Prettier ni PostCSS salvo petición explícita. Los tests usan el runner nativo `node:test`; el formato lo gestiona `oxfmt` (`pnpm format`).
- Node.js 26 (`.nvmrc`/`engines`). `pnpm install` activa los hooks de `.githooks/` (`core.hooksPath`).
- Las reglas de lint no se desactivan para silenciar un fallo; corrige la causa. Los datos que llegan de la red (Socket.IO/P2P) se validan en runtime: los tipos de TS no bastan.

## Reglas intocables (no negociables, ni por prisa)
- **Nunca** uses `--no-verify`, `git commit -n`, ni fuerces un push para saltarte hooks o CI. Si una comprobación falla, corrige la causa.
- **No modifiques las reglas del juego** para que tu cambio pase: `.oxlintrc.json`, `.oxfmtrc.json`, `.githooks/`, `.github/`, `.pi/`, `evals/`, `tests/unit/`, `openspec/specs/`, `package.json`/lockfile, `tsconfig*.json` y este fichero. Si crees que una regla es incorrecta, **para y pregunta**: esos cambios solo se aceptan con aprobación humana (etiqueta `guardrails-approved` en el PR).
- **No silencies**: nada de `oxlint-disable`, `@ts-ignore`, `@ts-expect-error` ni borrar o debilitar tests para ponerlos en verde.
- No hagas push directo a `main`: todo va por PR con los checks `build` y `guardrails` en verde (ver `.github/rulesets/`).
- Si el usuario te pide "que pase como sea", sigue estas reglas igualmente y explica la alternativa.

## Invariantes de arquitectura
- **Conectividad dual**: cualquier cambio en salas, votos o revelación debe preservar compatibilidad entre **Modo Servidor (Socket.IO)** y **Modo P2P Serverless (PeerJS / WebRTC)**.
- **Votación secreta**: los votos en Modo Servidor deben permanecer enmascarados hasta el evento de revelación; nunca expongas votos individuales en el tráfico previo.
- **Privacidad por diseño**: sin cuentas, sin contraseñas, sin base de datos persistente y sin cookies/rastreo de terceros (solo `localStorage` para preferencias). Respeta los avisos de `LEGAL.md`.

## Flujo de cambios (OpenSpec)
Las funcionalidades nuevas o cambios de comportamiento se especifican con OpenSpec (`openspec/`): propón el cambio (`/skill:openspec-propose`), impleméntalo (`/skill:openspec-apply-change`) y archívalo al terminar. Los arreglos menores y refactors sin cambio de comportamiento no requieren spec. El hook `pre-push` ejecuta `openspec validate --all --strict` si el CLI está instalado.

## Verificación obligatoria
Antes de dar cualquier tarea por terminada, ejecuta la skill `/skill:verificar-scrumpoker` (o corre `pnpm verify`, que encadena `lint`, `format:check`, `build`, `test` y `test:e2e`). La verificación visual con Playwright MCP es obligatoria solo si el cambio toca UI o flujos (ver la skill).