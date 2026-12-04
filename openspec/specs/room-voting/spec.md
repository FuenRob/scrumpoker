# room-voting Specification

## Purpose
Invariantes de las salas de estimación de Scrum Poker, comunes al Modo Servidor (Socket.IO) y al Modo P2P Serverless (PeerJS / WebRTC).

## Requirements

### Requirement: Conectividad dual
El sistema SHALL ofrecer el mismo comportamiento de sala en Modo Servidor (Socket.IO) y en Modo P2P (PeerJS), reutilizando la misma lógica de dominio (`roomEngine`).

#### Scenario: Mismo estado en ambos modos
- **WHEN** se aplica la misma secuencia de acciones en una sala
- **THEN** el estado que recibe un participante en Modo P2P es idéntico al que recibiría en Modo Servidor

### Requirement: Votación secreta
El sistema MUST NOT exponer el voto individual de un participante a los demás antes del evento de revelación.

#### Scenario: Votación en curso
- **WHEN** hay votos emitidos y la sala no ha sido revelada
- **THEN** cada participante recibe únicamente su propio voto y, de los demás, solo si han votado

#### Scenario: Revelación
- **WHEN** se revelan las cartas
- **THEN** todos los participantes reciben los votos de todos

### Requirement: Validación de datos de red
El sistema SHALL validar en runtime todo dato recibido por Socket.IO o por un peer P2P antes de incorporarlo al estado de la sala.

#### Scenario: Payload con tipos incorrectos
- **WHEN** un cliente envía valores no booleanos en campos booleanos, o campos desconocidos
- **THEN** el estado de la sala conserva únicamente valores del tipo esperado

### Requirement: Privacidad por diseño
El sistema MUST NOT requerir cuentas ni contraseñas, MUST NOT persistir datos en base de datos ni usar cookies o rastreo de terceros; SHALL limitar el almacenamiento local a preferencias en `localStorage`.

#### Scenario: Cierre de sala
- **WHEN** todos los participantes abandonan una sala
- **THEN** el servidor descarta su estado tras un periodo de gracia sin persistirlo
