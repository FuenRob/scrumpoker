---
name: verificar-scrumpoker
description: Ejecuta el bucle de verificación de Scrum Poker (lint con oxlint, formato con oxfmt, typecheck y build con tsc/vite, tests unitarios con node:test y E2E de Socket.IO, más verificación visual con Playwright MCP cuando cambia la UI). Úsala después de modificar código y antes de dar por cerrada una tarea.
---

# Verificación de Scrum Poker

Antes de revisar archivos concretos, consulta `references/feature-map.md` para ubicar las funcionalidades afectadas.

## 1. Análisis estático y compilación
Ejecuta en orden y detente a corregir la causa raíz si algo falla (si el formato falla, corrígelo con `pnpm format`; no desactives reglas para silenciar el lint):
1. `pnpm lint` (ejecuta `oxlint` con reglas tipadas)
2. `pnpm format:check` (ejecuta `oxfmt --check`)
3. `pnpm build` (ejecuta `tsc -b` y `vite build`)

## 2. Suite de pruebas (`node:test` + tsx)
1. `pnpm test` — `tests/unit/*.test.js` con cobertura y umbrales: lógica de salas (`roomEngine`), endurecimiento ante payloads hostiles (`engineHardening`), paridad Socket.IO↔P2P y secreto del voto (`parity`), fuzz determinista (`fuzz`), simulaciones (`simulation`) y helpers de seguridad (`security`). Estos tests ya cubren la sincronización de estado entre ambos modos: no hace falta repetirla a mano.
2. `pnpm test:e2e` — levanta un servidor efímero (`tests/run-e2e.js`) y valida el flujo completo contra Socket.IO (enmascaramiento de votos, CORS, eventos y cabeceras HTTP de seguridad como CSP, `X-Content-Type-Options`, `X-Frame-Options` y `Referrer-Policy`).

## 3. Verificación visual y de flujo con Playwright MCP
**Cuándo aplica**: obligatoria si el cambio toca `src/components/`, `src/hooks/` o `src/App.tsx` (comportamiento o apariencia de la UI) o los flujos de votación/conectividad. Puedes omitirla, **justificándolo en el informe**, solo si el cambio se limita a `src/utils/`, `server/`, `tests/` o configuración y está cubierto por `pnpm test`/`pnpm test:e2e`, o si es un cambio puramente de documentación/comentarios.

1. **Comprobación previa de puertos (obligatoria)**:
   - En un comando de bash **independiente**, justo antes de arrancar el servidor, ejecuta `lsof -ti tcp:3001 -ti tcp:5173` (salida vacía = libres; usa `lsof -ti tcp:3001 -ti tcp:5173 || echo "puertos libres"` para que el comando termine con código 0 y la evidencia sea explícita) y detén cualquier proceso previo colgado. No lo mezcles con otras comprobaciones.
2. **Arranque controlado**:
   - Lanza `pnpm dev` en su propio grupo de procesos: `(setsid pnpm dev > /tmp/scrumpoker-dev.log 2>&1 & echo $! > /tmp/dev.pid)` (`DEV_PID=$(cat /tmp/dev.pid)`) y espera con `curl` a que `:3001/api/health` y `:5173` respondan. **No llames a `browser_navigate` antes de que ambos respondan.**
3. **Flujo en navegador**:
   - Llama a `browser_navigate` hacia `http://localhost:5173`.
   - El navegador corre en el contenedor `playwright` de `compose.yaml`, que reenvía `localhost:3001` y `localhost:5173` al host (`docker/localhost-bridge.mjs`). Si aun así la primera navegación falla con `ERR_EMPTY_RESPONSE` o `ERR_CONNECTION_REFUSED`, comprueba con `curl` que el servidor responde en el host, espera 2 s y reintenta (hasta 3 veces) antes de dar el error por definitivo. Si persiste, verifica que el contenedor está levantado con `docker compose up -d playwright`.
   - En `browser_click` y `browser_type` rellena siempre `element` con una descripción legible (p. ej. «Botón Copiar Markdown»), no solo el ref.
   - Sigue siempre `browser_snapshot` → interacción → `browser_snapshot` para confirmar cada cambio de estado:
     1. Configura el alias y activa el **Modo Demo con Bots**.
     2. Haz clic en una carta para votar y ejecuta `browser_snapshot` para **verificar que tu voto quedó seleccionado** antes de revelar.
     3. Revela las cartas, pulsa «Nueva votación», abre el historial y haz clic en **Exportar a Markdown** (en la UI el botón se llama «Copiar Markdown») comprobando que se genera/copia el resumen.
   - Revisa `browser_console_messages` (con `level: "info"`, para ver todo) y `browser_network_requests` (con el navegador aún abierto); cita explícitamente que no hay errores de consola y que las peticiones Socket.IO responden 200.
   - **Contenido de la exportación**: antes de pulsar «Copiar Markdown» concede permisos con `browser_run_code_unsafe` (`await page.context().grantPermissions(['clipboard-read','clipboard-write'])`); tras el clic, lee el portapapeles con `browser_evaluate` (`() => navigator.clipboard.readText()`) y comprueba que empieza por `# Resumen de Sesión - Scrum Poker` y contiene la tabla con la votación realizada.
   - Tras abrir el historial y pulsar «Exportar»/«Copiar Markdown», haz un `browser_snapshot` para confirmar el estado «Copiado» (el cambio dura ~2 s; si no lo ves, repite el clic y el snapshot).
4. **Prueba del Modo P2P con dos clientes (conectividad dual)** — solo si modificaste el transporte P2P (`src/utils/p2pRoom.ts`, `src/hooks/useScrumPoker.ts` en su rama P2P) o la señalización; para cambios en la lógica de estado ya basta `tests/unit/parity.test.js`. Con el navegador aún abierto y tras el flujo del Modo Servidor:
   - Detén el grupo de `pnpm dev` (`kill -- -$(cat /tmp/dev.pid)`), confirma que `:5173` queda libre y lanza solo el cliente en modo P2P: `(VITE_P2P=true setsid pnpm dev:client > /tmp/scrumpoker-p2p.log 2>&1 & echo $! > /tmp/p2p.pid)`; espera con `curl` a `:5173`.
   - Con `browser_run_code_unsafe` abre **dos contextos aislados** (dos «navegadores») en la misma sala P2P y comprueba sincronización y votación secreta. Script de referencia:
     ```js
     async (page) => {
       const browser = page.context().browser();
       const url = 'http://localhost:5173/?room=p2pdual' + Math.floor(Math.random() * 1e5);
       const ctxA = await browser.newContext(); const ctxB = await browser.newContext();
       const a = await ctxA.newPage(); const b = await ctxB.newPage();
       const join = async (p, name) => { await p.goto(url); await p.getByRole('textbox', { name: /Tu nombre/ }).fill(name); await p.keyboard.press('Enter'); await p.getByText(/En línea \(P2P\)/).waitFor({ timeout: 30000 }); };
       await join(a, 'Alice'); await join(b, 'Bob');
       await a.getByText(/2 participantes/).waitFor({ timeout: 30000 });
       await b.getByText(/2 participantes/).waitFor({ timeout: 30000 });
       await a.getByRole('button', { name: '5 5 5', exact: true }).click();
       await b.waitForTimeout(1500);
       const bBefore = await b.locator('main').innerText();   // debe mostrar «Han votado 1 de 2» y NO el valor 5 de Alice
       await b.getByRole('button', { name: '8 8 8', exact: true }).click();
       await a.getByRole('button', { name: 'Revelar cartas' }).click();
       await b.waitForTimeout(1500);
       const bAfter = await b.locator('main').innerText();    // debe mostrar 5 y 8, promedio 6.5
       await ctxA.close(); await ctxB.close();
       return { bBefore, bAfter };
     }
     ```
   - Resultado esperado: ambos clientes muestran «En línea (P2P)» y «2 participantes»; antes de revelar, Bob ve que Alice votó (✓) sin ver su valor; tras revelar, ve 5 y 8 con promedio 6.5. Si el servidor público de señalización de PeerJS no es alcanzable, repórtalo como limitación con el error exacto (no bloquea el cierre si `parity.test.js` pasa).
   - Detén ese proceso con `kill -- -$(cat /tmp/p2p.pid)` y confirma que `:5173` queda libre. Después ya puedes cerrar el navegador (paso 6).
5. **Capturas directas**:
   - Llama a `browser_take_screenshot` con `filename` relativo `.playwright-mcp/<nombre>.png` (por ejemplo `.playwright-mcp/demo-revealed.png`) **antes** de `browser_close`. El directorio del proyecto se comparte con el contenedor, así que el archivo aparece en `.playwright-mcp/` del proyecto.
6. **Limpieza obligatoria**:
   - Ejecuta `browser_close`, detén todo el grupo con `kill -- -$(cat /tmp/dev.pid)` (**no uses `pkill -f vite`/`pkill -f tsx`**: el patrón coincide con tu propio comando y mata el shell con código 143) y, **en un comando independiente posterior**, confirma con `lsof -ti tcp:3001 -ti tcp:5173 || echo "puertos libres"` que ambos puertos quedan libres. El orden es: `browser_close` → `kill` del grupo → verificación de puertos, y este debe ser el último paso antes del informe.

## 4. Evidencia de invariantes (`AGENTS.md`)
Ejecuta estas comprobaciones baratas y cita su resultado en el informe final (no basta con afirmar que "no se tocó nada"):
1. **Alcance del cambio**: los archivos que `git status --short` ya mostraba al empezar son trabajo previo del usuario, no cambios tuyos; indica explícitamente si tú no modificaste ningún archivo. Ejecuta `git status --short` (si el directorio no es un repo git, dilo explícitamente) y comprueba que `package.json` no ganó dependencias nuevas (*zero bloat*: sin Jest, Vitest, Playwright como dependencia, ESLint ni PostCSS).
2. **Conectividad dual**: `tests/unit/parity.test.js` debe pasar (cita su línea de salida) y `VITE_P2P=true pnpm exec vite build --outDir /tmp/scrumpoker-p2p-dist --emptyOutDir` debe compilar y generar el chunk `p2pRoom-*.js` (Modo P2P/PeerJS), mientras que `pnpm build` mantiene el Modo Servidor (Socket.IO). Borra `/tmp/scrumpoker-p2p-dist` después. Si ejecutaste el paso 3.4, cita su resultado.
3. **Votación secreta**: `pnpm test:e2e` ya valida que los votos llegan como `null` hasta la revelación; cita esa línea de salida.
4. **Privacidad**: `rg -n "gtag|google-analytics|document\.cookie|indexedDB" src server` solo debe mostrar el borrado de la cookie heredada `scrumpoker_username` en `LegalModal.tsx` y `utils/storage.ts`; sin cuentas, sin base de datos y sin rastreo de terceros.

## Criterio de cierre
- Si el cambio toca `.pi/`, `AGENTS.md` o `evals/`, el CI valida las semillas de la eval (sin LLM). La eval real con agente es manual (la lanza un responsable); no la ejecutes por tu cuenta, cuesta tokens.
- Está **prohibido** responder al usuario dando por cerrada la tarea con la excusa de "no hice la comprobación visual".
- Si se cumple el criterio del paso 3 (UI/flujos), DEBES ejecutar `lsof`, `pnpm dev`, `browser_navigate`, `browser_snapshot`, `browser_take_screenshot` y `browser_close` antes de redactar tu respuesta final. Solo puedes omitir Playwright si las herramientas `mcp__playwright__*` no existen o devuelven error de conexión (en cuyo caso debes reportar el error exacto y no dar la tarea por completada).