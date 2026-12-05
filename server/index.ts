// Punto de entrada: arranca el servidor HTTP + Socket.IO definido en ./app.ts
import { server, isProduction } from './app.ts';

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || (isProduction ? '127.0.0.1' : '0.0.0.0');
server.listen(PORT, HOST, () => {
  console.log(`> Servidor de Scrum Poker corriendo en http://${HOST}:${PORT}`);
});
