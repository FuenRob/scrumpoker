# 🃏 Scrum Poker - Estimaciones Ágiles en Tiempo Real

Aplicación web moderna y colaborativa de **Scrum Poker** diseñada para equipos ágiles que necesitan estimar el esfuerzo de sus tareas y User Stories de manera fluida, privada y en tiempo real.

Construida con **ReactJS**, **Tailwind CSS**, **Node.js + Socket.IO**, gestionada con **pnpm**.

---

## 🚀 Características Principales

1. **Salas Privadas por Enlace**:
   - Cada sala cuenta con un identificador único.
   - Acceso exclusivo mediante enlace directo (`?room=xyz123`).
   - Botón de un solo clic para copiar e invitar a tus compañeros al instante.

2. **Definición Obligatoria de Nombre de Usuario**:
   - Al entrar por primera vez a la plataforma o a cualquier sala compartida, se solicita tu nombre o alias.
   - Elección de color de ficha/avatar personalizado.
   - Posibilidad de elegir entre rol de **Participante** (vota) u **Observador** (Scrum Master, Product Owner o Stakeholder que solo visualiza).
   - Puedes cambiar tu nombre o avatar en cualquier momento haciendo clic en tu perfil.

3. **Votaciones Ocultas y Revelación Simultánea**:
   - Cada participante elige su carta de estimación en secreto.
   - Los compañeros ven quién ha votado ya (ficha lista con carta boca abajo), pero **nadie puede ver los votos de los demás** (ni siquiera inspeccionando el tráfico de red, los votos se enmascaran en el servidor).
   - Cualquier participante puede pulsar el botón **"Revelar Cartas"** para mostrar las estimaciones de todos al mismo tiempo.

4. **Estadísticas y Análisis de Consenso**:
   - **Promedio (Media)** de esfuerzo de la historia.
   - **Mediana** y **Moda** (el valor más votado).
   - **Porcentaje de consenso** y detección de divergencias entre el valor mínimo y máximo.
   - Celebración con fuegos artificiales de confeti si todo el equipo coincide (100% de acuerdo).
   - Gráfico de barras con la distribución de votos por cada puntuación.

5. **Múltiples Barajas de Estimación**:
   - **Scrum Estándar (Modificada)**: `0, 0.5, 1, 2, 3, 5, 8, 13, 20, 40, 100, ?, ☕`
   - **Fibonacci Puro**: `0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89, ?, ☕`
   - **Tallas de Camiseta (T-Shirt)**: `XS, S, M, L, XL, XXL, ?, ☕`
   - **Potencias de 2**: `0, 1, 2, 4, 8, 16, 32, 64, ?, ☕`

6. **Historial de Sesión y Exportación**:
   - Registro automático de cada historia estimada durante la sesión.
   - Exportación con 1 clic en formato Markdown para copiar directamente a **Jira, Notion, GitHub Issues o Slack**.

7. **Modo Demo con Bots Integrado**:
   - Si quieres probar la herramienta en solitario sin compañeros conectados en ese momento, puedes pulsar **"Probar con bots"** para simular una votación con 3 compañeros automáticos.

---

## 🛠️ Tecnologías Utilizadas

- **Frontend**: [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/), [Tailwind CSS v4](https://tailwindcss.com/)
- **Iconos y Efectos**: [lucide-react](https://lucide.dev/), [canvas-confetti](https://www.npmjs.com/package/canvas-confetti)
- **Backend / Real-time**: [Node.js](https://nodejs.org/), [Express](https://expressjs.com/), [Socket.IO](https://socket.io/) y soporte P2P serverless con [WebRTC / PeerJS](https://peerjs.com/)
- **Herramienta de Construcción**: [Vite](https://vitejs.dev/)
- **Gestor de Paquetes**: [pnpm](https://pnpm.io/)

---

## 🌐 Conectividad Dual: WebSockets & WebRTC P2P

Scrum Poker cuenta con una arquitectura de sincronización híbrida:
1. **Modo Servidor (Socket.IO)**: Al ejecutarse en local (`pnpm dev` o `pnpm start`) o en un servidor dedicado (configurado vía variable de entorno `VITE_SERVER_URL`), se conecta al servidor Node.js central.
2. **Modo P2P Serverless (WebRTC)**: En despliegues estáticos como **GitHub Pages** (donde no existe un backend Node.js), la aplicación conmuta automáticamente a WebRTC Peer-to-Peer. Los compañeros se conectan en tiempo real directamente entre navegadores sin coste ni necesidad de servidor backend.

---

## 📦 Instalación y Ejecución

### 1. Clonar e instalar dependencias con `pnpm`:
```bash
git clone https://github.com/FuenRob/scrumpoker.git
cd scrumpoker
pnpm install
```

### 2. Iniciar en Modo Desarrollo (Frontend + Servidor Socket.IO):
```bash
pnpm dev
```
- La aplicación abrirá Vite en: `http://localhost:5173`
- El servidor WebSocket correrá en: `http://localhost:3001` (con proxy automático configurado).

### 3. Ejecutar en Modo Producción (Puerto único):
```bash
# Compilar frontend
pnpm build

# Arrancar servidor que sirve frontend + WebSockets
pnpm start
```
- Disponible en: `http://localhost:3001`

---

## 🧪 Pruebas Automatizadas

Para validar el motor de salas, estadísticas y helpers de seguridad (sin necesidad de servidor):
```bash
pnpm test
```

Para validar el flujo completo de sincronización en tiempo real contra el servidor Socket.IO (enmascaramiento de votos, cabeceras HTTP de seguridad, CORS y eventos):
```bash
# Con el servidor arrancado en segundo plano (pnpm start)
pnpm test:e2e
```

---

## ⚖️ Privacidad y Cumplimiento Legal

Scrum Poker cumple estrictamente con el marco legal aplicable en España y la Unión Europea (**RGPD / GDPR**, **LOPDGDD**, **LSSI-CE** y **Directiva ePrivacy**):

- 🏛️ **[Aviso Legal](./docs/legal/AVISO-LEGAL.md)**: Información del titular (Roberto Morais / FuenRob), licencia de software libre y limitación de responsabilidad.
- 🔒 **[Política de Privacidad](./docs/legal/POLITICA-DE-PRIVACIDAD.md)**: Privacidad por diseño: sin registros ni contraseñas, voto secreto enmascarado en el servidor y tratamiento efímero en memoria volátil.
- 🍪 **[Política de Cookies y Almacenamiento Local](./docs/legal/POLITICA-DE-COOKIES.md)**: Zero tracking publicitario. Uso exclusivo de `localStorage` para preferencias y persistencia de sesión sin cookies de terceros invasivas (exento de banner intrusivo según Art. 22.2 LSSI).
- 📜 **[Términos y Condiciones de Uso](./docs/legal/TERMINOS-DE-USO.md)**: Normas de conducta y uso aceptable de las salas virtuales.

Consulta el compendio completo en **[LEGAL.md](./LEGAL.md)** o directamente desde el pie de página de la aplicación web.

