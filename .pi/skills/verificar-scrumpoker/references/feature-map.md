# Feature Map — Scrum Poker

Guía de navegación desde el punto de vista del usuario para verificar flujos con Playwright MCP.
URL base en desarrollo: `http://localhost:5173` (proxy hacia el servidor Socket.IO en `:3001`).

## 1. Entrada a sala y conectividad
- **Acceso por enlace privado:** Navegar directamente a `/?room=<id>` (ej. `/?room=test-123`) sin registro ni contraseña.
- **Modo Servidor (Socket.IO):** Activo por defecto en desarrollo local cuando `VITE_SERVER_URL` apunta al backend o mediante el proxy de Vite.
- **Modo P2P Serverless (WebRTC):** Activo en despliegues estáticos sin servidor mediante PeerJS.

## 2. Identidad y selección de rol
- **Entrada en sala:** Introducir **alias obligatorio** y elegir **color de avatar**.
- **Roles disponibles:**
  - **Participante:** con derecho a voto.
  - **Observador:** pensado para Scrum Masters, Product Owners o Stakeholders (sin voto).
- **Elementos UI / Selectores** (diálogo `NameModal`, `role=dialog`; se abre solo la primera vez o desde el botón de perfil):
  - Campo de alias: `textbox` «Tu nombre o alias *» (placeholder «Ej. Carlos Dev, Laura QA»).
  - Color de avatar: `group` «Color de ficha» con botones `button` «Seleccionar color #RRGGBB» (p. ej. «Seleccionar color #6366f1»).
  - Rol: `group` «Rol en la sala» con `button` «Participante Vota estimaciones» y `button` «Observador Solo visualiza».
  - Confirmar: `button` «Guardar y empezar» (primera vez), «Unirme a la sala» (si se llega con `?room=`) o «Guardar cambios» (editar perfil); `button` «Cancelar» solo si el diálogo es cerrable.
  - Reabrir el perfil: en el lobby, `button` «Nombre: <alias>» (o «Nombre: Configurar»); dentro de la sala, `button` con el alias del usuario (título «Editar mi perfil»).

## 3. Modo Demo con Bots (prueba individual rápida)
- **Propósito:** Simular una sesión completa con **3 compañeros automáticos** sin abrir varias pestañas.
- **Cómo llegar:**
  - Desde el lobby: `button` «Modo Demo» (tarjeta «¿Quieres probar en solitario?» / «Genera una sala con 3 compañeros simulados.»). Requiere haber configurado el alias; si no, se usa «Tú (Scrum Master)».
  - Desde una sala con un solo participante: `button` «Bots de prueba» en la cabecera (título «Añadir compañeros bots para probar»; visible a partir de `md`).

## 4. Barajas disponibles
- **Opciones:** Scrum Estándar modificada, Fibonacci puro, Tallas de Camiseta (T-Shirt) y Potencias de 2.
- **Cómo cambiarla:**
  - Al crear la sala (lobby, tarjeta «Crear nueva sala»): `combobox` «Baraja de estimación» junto al campo `textbox` «Nombre de la sala» y el botón «Crear sala».
  - Dentro de la sala: `combobox` «Baraja de estimación» en la cabecera (solo visible a partir de `lg`; con viewports estrechos no aparece).

## 5. Votación secreta, revelación y estadísticas
- **Emitir voto:** Seleccionar una carta de la baraja activa (el servidor enmascara los votos en red hasta la revelación). Cada carta es un `button` cuyo nombre accesible repite el valor (p. ej. «5 5 5»); la barra inferior indica «Elige tu carta de estimación:» y, tras votar, «Tu voto:». Los observadores no ven la baraja, sino «Modo observador activo» y un `button` «Votar».
- **Revelar cartas:** Pulsar el `button` **«Revelar cartas»** (deshabilitado hasta que haya al menos un voto; el estado previo muestra «Votación en curso» y «Han votado X de Y»).
- **Resultados tras revelar:**
  - Cálculo de **media, mediana, moda** y **porcentaje de consenso**.
  - Detección de divergencias y **gráfico de barras de distribución**.
  - **Efecto confeti** cuando se alcanza el **100% de acuerdo**.
- **Nueva ronda / siguiente historia:** tras revelar (panel «Cartas desveladas» / «Resultado de la ronda»), `button` **«Nueva votación»**; vuelve a «Votación en curso» y la baraja se reactiva.

## 6. Historial y exportación a Markdown
- **Historial:** Registro de las historias ya estimadas durante la sesión.
- **Exportación en 1 clic:** Pulsar el botón de exportar a **Markdown** y verificar la confirmación visual en el DOM (por ejemplo, cambio de estado del botón a «Copiado»).
- **Ubicación en UI:**
  - Abrir: `button` «Ver historial de estimaciones» en la cabecera de la sala (muestra un contador con las rondas registradas).
  - Panel: `dialog` «Historial de estimaciones» (cierra con `button` «Cerrar historial» o Escape). Sin rondas muestra «Sin estimaciones todavía».
  - Exportar: con al menos una ronda aparece «Exportar resumen:» y el `button` **«Copiar Markdown»**; al pulsarlo cambia a «Copiado» durante ~2 s y copia al portapapeles un resumen que empieza por `# Resumen de Sesión - Scrum Poker`.

## 7. Información legal (pie de página)
- **Enlaces accesibles desde el footer:** Aviso Legal, Política de Privacidad, Política de Cookies y Términos de Uso (sin banner intrusivo de cookies).