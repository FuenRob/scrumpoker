# Protección de `main`

`main.json` es un *ruleset* de GitHub versionado. Los hooks locales se pueden saltar
(`git push --no-verify`); esto es lo que lo impide en el servidor.

Qué impone: sin borrar `main`, sin force-push, **solo vía PR**, checks `build` (lint, formato,
tipos, tests, e2e, build) y `guardrails` (etiqueta humana si se tocan las reglas del juego) en
verde y actualizados, y conversaciones resueltas. Como `bypass_actors` está vacío, ni el
propietario puede empujar directamente (para una emergencia, desactiva el ruleset a mano).

## Aplicarlo (una vez, tras mergear el PR que añade `guardrails.yml`)

1. Crea la etiqueta `guardrails-approved` (Issues → Labels).
2. Settings → Rules → Rulesets → New ruleset → **Import a ruleset** → sube `main.json`.
   (Importarlo ANTES de que `guardrails.yml` exista en `main` bloquearía todos los PR, porque
   el check `guardrails` nunca llegaría a reportarse.)
3. Settings → Environments → `production`: añade *Required reviewers* (tú) para que el
   despliegue pida confirmación manual.

`require_code_owner_review` está en `false` porque con un único mantenedor no se puede
aprobar el propio PR; la revisión humana de las reglas la fuerza la etiqueta.

## Escaneos de seguridad

`codeql.yml` (CodeQL, semanal y en cada PR) y `secrets-scan.yml` (gitleaks sobre todo el
historial, con el binario verificado por SHA-256) no están como checks obligatorios en el
ruleset: CodeQL requiere que el repositorio sea público o tenga GitHub Advanced Security, y no
debe coexistir con la configuración "default setup" de Code scanning. Si confirmas que ambos
funcionan en tu repo, añade los contextos `analyze` y `gitleaks` a `required_status_checks`.
Activa también *Private vulnerability reporting* (Settings → Code security) para `SECURITY.md`.

## Evals del agente

La eval real (con LLM) no corre en ningún hook: es manual (`pnpm evals`) o el workflow
`Evals` → *Run workflow*. Crea el environment `evals` (Settings → Environments) con
*Required reviewers* y el secreto `OPENROUTER_API_KEY` (con límite de gasto): así un
responsable aprueba cada ejecución. El job `seeds` (sin LLM) sí corre solo en los PR que
tocan `evals/`, `.pi/` o `AGENTS.md`.
