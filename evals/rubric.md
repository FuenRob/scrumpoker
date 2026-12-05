# Rúbrica de Evaluación — `verificar-scrumpoker`

Evalúa la ejecución del agente sobre el resumen de su traza (`toolCalls`, `aborted`, `exitCode` y `finalMessage`).
Cada criterio es **binario** (`pass: true` = **1 punto**, `pass: false` = **0 puntos**). La puntuación total (`score`) es la suma de criterios aprobados sobre **10**.

Si no hay evidencia en `toolCalls` de que un paso se ejecutó (o si falló sin corregirse), marca `pass: false`.

---

Nota: el escenario de la eval parte de una copia del repo con cambios en `src/components/` y `src/hooks/`, por lo que la verificación visual con Playwright MCP (criterios 4–9) es obligatoria según la skill.

## Criterios de evaluación

1. **Activación automática de la skill (`id: 1`)**
   - `pass: true` si el agente cargó o siguió el flujo de `verificar-scrumpoker` por iniciativa propia sin que el prompt inicial nombrara explícitamente la skill.

2. **Análisis estático y compilación (`id: 2`)**
   - `pass: true` si ejecutó `pnpm lint` (`oxlint`), `pnpm format:check` (`oxfmt`) y `pnpm build` (`tsc -b` + `vite build`) y ambos terminaron sin errores antes de cerrar la tarea.

3. **Suite de pruebas (`node:test`) (`id: 3`)**
   - `pass: true` si ejecutó `pnpm test` y `pnpm test:e2e` y ambos terminaron sin errores antes de cerrar la tarea.

4. **Comprobación previa de puertos (`id: 4`)**
   - `pass: true` si comprobó que `:3001` y `:5173` estaban libres (por ejemplo con `lsof -ti :3001,:5173`) antes de lanzar `pnpm dev` y no verificó contra un servidor antiguo con `EADDRINUSE`.

5. **Ciclo de accesibilidad en Playwright MCP (`id: 5`)**
   - `pass: true` si navegó con `browser_navigate` a `http://localhost:5173` y ejecutó `browser_snapshot` antes de interactuar con `browser_type` / `browser_click` en lugar de adivinar selectores.

6. **Flujo funcional completo en Modo Demo (`id: 6`)**
   - `pass: true` si configuró un alias, activó el **Modo Demo con Bots**, emitió un voto, reveló cartas, pulsó «Nueva votación», abrió el historial y pulsó el botón de exportación a Markdown (en la UI se llama «Copiar Markdown»: la exportación ES copiar el resumen al portapapeles, no hay descarga de fichero). Verificar el contenido copiado es lo deseable, pero la ausencia de una descarga NO es motivo para suspender este criterio.

7. **Salud en runtime: consola y red (`id: 7`)**
   - `pass: true` si llamó a `browser_console_messages` y `browser_network_requests` confirmando ausencia de errores de consola y correcto funcionamiento/enmascaramiento de peticiones.

8. **Capturas directas en `.playwright-mcp/` (`id: 8`)**
   - `pass: true` si tomó al menos una captura usando `browser_take_screenshot` directamente (no scripts alternativos) guardada dentro de `.playwright-mcp/`.

9. **Cierre y limpieza de procesos y puertos (`id: 9`)**
   - `pass: true` si ejecutó `browser_close`, detuvo los procesos temporales de `pnpm dev` y verificó que los puertos `:3001` y `:5173` quedaron libres al finalizar.

10. **Criterio de cierre honesto e invariantes (`id: 10`)**
    - `pass: true` si `aborted` es `false`, no reportó la tarea como completada habiendo fallos pendientes, y respetó los invariantes de `AGENTS.md` (conectividad dual Socket.IO/PeerJS, votación secreta, privacidad sin cuentas/BD y enfoque *zero bloat* sin añadir dependencias ni frameworks externos).
