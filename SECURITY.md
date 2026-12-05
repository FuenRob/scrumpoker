# Política de seguridad

## Reportar una vulnerabilidad

**No abras un issue público.** Usa el reporte privado de GitHub:
[Security → Report a vulnerability](https://github.com/FuenRob/scrumpoker/security/advisories/new).

Incluye pasos para reproducirlo, versión/commit y el impacto que crees que tiene. Responderé en
cuanto pueda y coordinaremos la divulgación una vez publicado el arreglo.

## Versiones soportadas

Solo se mantiene la rama `main` (la versión desplegada en producción).

## Qué se considera una vulnerabilidad

Especialmente relevante en este proyecto:

- **Fuga de votos** antes de la revelación (Modo Servidor o Modo P2P).
- Suplantación de otro participante o del host de una sala.
- Evasión de los límites (eventos, conexiones, salas) o de las validaciones de entrada.
- XSS/inyección en nombres, títulos de historia o exportación a Markdown.
- Cabeceras de seguridad/CSP/CORS que permitan orígenes no autorizados.

## Garantías de diseño

Sin cuentas, sin contraseñas, sin base de datos persistente y sin cookies ni rastreo de terceros
(solo `localStorage` para preferencias). Ver `LEGAL.md`.

## Controles automáticos del repositorio

Lint con tipos, tests (incluido fuzz y paridad Socket.IO↔P2P), `pnpm audit`, CodeQL, escaneo de
secretos (gitleaks), Dependabot y protección de `main` (ver `.github/rulesets/`).
