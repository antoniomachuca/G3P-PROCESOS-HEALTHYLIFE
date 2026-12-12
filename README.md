# Healthy Life — Equipo 3 (E3)

Módulo de **eventos y actividades deportivas** de Healthy Life, la plataforma de salud y bienestar que construye la clase de Procesos de Desarrollo de Software (Universidad Rey Juan Carlos).

Este equipo es el dueño del catálogo, la ficha, la búsqueda y la reserva de plazas. El resto de módulos (usuarios, hábitos, comunidad, rutinas y nutrición) viven en los repositorios de los otros equipos y se conectan por el contrato de `contracts/`.

La normativa para construir el código está en [`.agents/AGENTS.md`](.agents/AGENTS.md). El enunciado de la práctica y la plantilla de pull request están en la misma carpeta. Cualquier cambio de producto tiene que salir de una issue del proyecto Jira **G3P**.

## Equipo

- IvoDev14
- nevillegil
- alonsoo-cmd
- sergiomadrz
- saraguillenmtz
- dianalopezlozano
- antoniomachuca

## Stack

| Capa | Elección |
| --- | --- |
| Interfaz | React + TypeScript + Vite |
| API | Node.js + TypeScript, prefijo `/api/v1`, puerto 3001 |
| Primera historia | JSON de solo lectura (`data/eventos.json`, forma de `contracts/eventos.ejemplo.json`) |
| Persistencia posterior | SQLite en un archivo, sin servidor de base de datos |
| Identidad visual | [URJC Brand Guide 2015](https://www.behance.net/gallery/26678885/URJC-Brand-Guide-2015): rojo `#E30420`, blanco `#FFFFFF`, negro `#000000`, tipografía Gill Sans |

## Jira

- Sitio: https://ivohagmartinez-1789992099071.atlassian.net
- Backlog: https://ivohagmartinez-1789992099071.atlassian.net/jira/software/projects/G3P/boards/34/backlog
- Una issue, una rama: `feature/G3P-123-descripcion-corta`
- El título del pull request y los commits empiezan por `G3P-123`
- En GitHub, `G3P-123` enlaza solo a la issue de Jira

## Registro de decisiones

[`.agents/LOG.md`](.agents/LOG.md) recoge los cambios de opinión y de alcance del equipo, con su fecha, el motivo y el impacto en Jira. Cualquier agente o miembro del equipo debe leerlo antes de proponer o implementar un cambio de alcance; si el cambio nace en una conversación, se añade allí una entrada nueva.

## Contrato con los otros equipos

`contracts/eventos.ejemplo.json` es el mock de intercambio. `contracts/notificaciones.ejemplo.json` es la forma de los recordatorios (HU-18). Los identificadores de usuario (`userId`), grupo (`communityGroupId`) y rutina (`routineId`) son strings opacos de E1, E4 y E5. Este módulo no implementa sus pantallas.

## Datos

`data/eventos.json` es la semilla, con la misma forma que `contracts/eventos.ejemplo.json`. El contrato público sigue llamando al aforo `aforoMaximo` y `plazasDisponibles`.

La migración de G3P-33 crea la base SQLite `data/e3.sqlite` (no se versiona). En las tablas los campos de aforo se llaman `capacidad` y `plazas_libres`. El estado del evento es `abierta`, `cancelada` o `finalizada`. El estado de la reserva es `confirmada`, `en_espera`, `cancelada`, `asistida` o `no_presentado`.

Desde `apps/api`, con Node 22.18 o superior (TypeScript se ejecuta directamente, sin dependencias):

```bash
npm test
npm run migrate
```

`npm test` comprueba el esquema, la reserva y la carrera por la última plaza: de varias peticiones simultáneas solo una queda confirmada y el resto pasa a lista de espera, con el aforo en cero. `npm run migrate` aplica la migración y carga la semilla. `npm start` levanta la API en el puerto 3001.

## Demo web y reserva

Requisitos: Docker Desktop con Docker Compose. Desde la raíz del repositorio:

```bash
docker compose up --build
```

Abre <http://localhost:5173>. El catálogo consulta `GET /api/v1/events` en la API y muestra las plazas actuales. Entra en una actividad o pulsa **Reservar plaza** en su tarjeta. La demo usa el usuario temporal `usr_mock_010`; una reserva disponible se confirma y actualiza el contador. Si otra petición ocupa la última plaza antes, la respuesta puede entrar en lista de espera. Un `409 Conflict` se muestra como conflicto y actualiza el catálogo.

La base SQLite se conserva en `data/e3.sqlite` gracias al volumen local `./data`. Para detener la demo, pulsa `Ctrl+C` en la terminal. Para reiniciarla, vuelve a ejecutar `docker compose up`.

Para ejecutar la aplicación sin Docker, inicia la API desde `apps/api` con `npm start` y, en otra terminal, instala las dependencias desde `apps/web` con `npm install` y ejecuta `npm run dev`. Vite estará disponible en <http://localhost:5173> y reenviará las llamadas `/api` a la API local.

Reservar una plaza:

```bash
curl -X POST http://127.0.0.1:3001/api/v1/events/evt_001/reservations -H 'X-User-Id: usr_mock_010'
```

Si queda plaza, la respuesta es `201` con `estado` `confirmada` y `plazasDisponibles` una unidad menor. Si dos peticiones compiten por la última plaza, una queda `confirmada` y la otra `en_espera`, y el aforo no baja de cero. El usuario llega en la cabecera `X-User-Id`. El ejemplo de esa respuesta está en `contracts/eventos.ejemplo.json` (`ejemploReserva`).

Consultar eventos de un usuario (integración E2 / telemetría y hábitos):

```bash
curl http://127.0.0.1:3001/api/v1/users/usuario-demo-001/events
# O también en ruta directa:
curl http://127.0.0.1:3001/users/usuario-demo-001/events
```

Devuelve `{ user_id, events }`. Si el usuario tiene reservas confirmadas, devuelve sus eventos con `enrolled: true`. Si aún no tiene reservas, devuelve los eventos activos recomendados (`enrolled: false`). Incluye `event_id`, `name`, `type`, `location`, `available_places`, `activity_dates` y `estimated_calories` estimadas según el deporte y la duración.

HU-01 (G3P-8): `GET /api/v1/events` devuelve `{ "eventos": [...] }` solo con eventos `abierta` cuyo `fin` no ha pasado, ordenados por `inicio`. Lee `data/eventos.json` / SQLite. El contrato añade `imagenUrl` (ruta o URL de la imagen, puede ser null).
HU-08 (G3P-55): `GET /api/v1/events/{id}` devuelve un evento de SQLite con la misma forma que el listado (también si no está en el catálogo activo) o `404` con `{ "mensaje": "Evento no encontrado" }`. La ficha tiene el botón **Editar actividad**, que abre el formulario de edición precargado con esos datos; tipo de deporte, lugar y plazas ocupadas salen en solo lectura.

HU-08 (G3P-58): **Guardar cambios** envía al `PATCH` solo los campos modificados, con la cabecera `X-User-Id` del usuario de demo. Si va bien, la ficha y el catálogo se actualizan al momento y aparece un aviso de éxito. Si la API rechaza la capacidad por debajo de los inscritos (`409`), se abre un modal con su mensaje y el formulario conserva lo escrito; el resto de rechazos (`400`, `403`, red) salen como alerta dentro del formulario.

HU-08 (G3P-56): `PATCH /api/v1/events/{id}` actualiza los campos editables de un evento: `titulo`, `descripcion`, `inicio`, `fin`, `nivel`, `lugar.puntoEncuentro`, `material` y `aforoMaximo`. Solo se envían los que cambian, con las mismas claves del contrato, y responde `200` con el evento actualizado. Si la capacidad nueva es menor que las plazas ya ocupadas responde `409` («La capacidad no puede ser menor al número de usuarios ya inscritos»). Un `inicio` que no sea futuro, un `fin` anterior al inicio o un campo bloqueado (`deporte`, el resto de `lugar`, `plazasDisponibles`, `estado`, `organizadorId`…) responden `400`. Las plazas libres se recalculan en la misma transacción: `plazasDisponibles = aforoMaximo - ocupadas`.

HU-08 (G3P-57): solo el organizador del evento puede editarlo. El usuario llega en la cabecera `X-User-Id` (sustituto temporal hasta que E1 fije su mecanismo) y debe coincidir con `organizadorId`. Sin cabecera responde `401` («Falta la cabecera X-User-Id»); con otro usuario responde `403` («Solo el organizador del evento puede editarlo») y el evento no cambia. El permiso se comprueba antes que los datos del cuerpo.

```bash
curl -X PATCH http://127.0.0.1:3001/api/v1/events/evt_001 -H 'Content-Type: application/json' -H 'X-User-Id: usr_mock_001' -d '{"aforoMaximo": 10, "lugar": {"puntoEncuentro": "Puerta norte"}}'
```

HU-09 (G3P-81): `POST /api/v1/events/{id}/cancel` con el cuerpo `{ "motivo": "..." }` cancela una actividad. Solo puede hacerlo el organizador (cabecera `X-User-Id` igual a `organizadorId`): sin cabecera responde `401` y con otro usuario `403`. En una sola transacción el evento pasa a `estado: "cancelada"`, guarda el motivo en `motivoCancelacion`, todas sus inscripciones `confirmada` y `en_espera` pasan a `cancelada` y las plazas libres vuelven a la capacidad. Responde `200` con el evento cancelado, que deja de salir en el catálogo y en **Mis actividades** y no admite reservas. Un motivo vacío o de más de 500 caracteres responde `400`; un evento ya cancelado o ya finalizado (por estado o porque su `fin` ha pasado) responde `409`. La columna `motivo_cancelacion` la añade la migración `002`.

```bash
curl -X POST http://127.0.0.1:3001/api/v1/events/evt_001/cancel -H 'Content-Type: application/json' -H 'X-User-Id: usr_mock_001' -d '{"motivo": "Lluvia o condiciones meteorológicas adversas"}'
```

HU-10 (G3P-115): `POST /api/v1/events` admite el campo opcional `recurrencia: { "dias": ["martes", "jueves"], "semanas": 4 }` para crear un evento que se repite cada semana. Los días se escriben `lunes` … `domingo`, sin tildes, y `semanas` es un entero entre 1 y 52. Cada día elegido empieza en su primera aparición a partir de `inicio` y se repite `semanas` veces, a la misma hora de Madrid también tras el cambio de hora. Se crea una sesión independiente por fecha, cada una con su propio `id`, el mismo aforo y los mismos datos base, y todas sus plazas libres; si hay `fechaLimiteInscripcion`, cada sesión la conserva con la misma antelación, contada en hora de Madrid (un límite «2 días antes a las 19:00» sigue a las 19:00 tras el cambio de hora). Si la hora de inicio no existe un día (el salto de 02:00 a 03:00 de marzo), esa sesión empieza una hora más tarde y dura lo mismo que las demás. Todas las sesiones se guardan en una sola transacción: si una falla, no se guarda ninguna. Responde `201` con `{ "eventos": [...] }`. Una recurrencia no válida responde `400`. Sin `recurrencia` (o con `null`), el alta crea un único evento como antes. En la web (G3P-116), el formulario **Publicar actividad deportiva** tiene la casilla **Evento recurrente**: al marcarla se eligen los días de la semana y el número de semanas, se muestra cuántas sesiones se crearán y, al publicar, todas aparecen en el catálogo.

```bash
curl -X POST http://127.0.0.1:3001/api/v1/events -H 'Content-Type: application/json' -d '{"titulo": "Entrenamiento de running", "deporte": "running", "nivel": "intermedio", "descripcion": "Series en pista", "inicio": "2027-01-12T19:00:00+01:00", "fin": "2027-01-12T20:00:00+01:00", "lugar": {"nombre": "Pista de atletismo", "puntoEncuentro": "Gradas", "municipio": "Fuenlabrada", "direccion": "Campus de Fuenlabrada", "lat": 40.2849, "lng": -3.8188}, "aforoMaximo": 12, "material": [], "organizadorId": "usr_mock_010", "communityGroupId": null, "routineId": null, "recurrencia": {"dias": ["martes"], "semanas": 4}}'
```

HU-17 (G3P-28): `GET /api/v1/me/events` devuelve `{ "eventos": [...] }` con las actividades en las que el usuario tiene reserva `confirmada` y cuyo `fin` aún no ha pasado, ordenadas por `inicio`, con la misma forma que el catálogo (incluye `lugar.puntoEncuentro`). El usuario llega en la cabecera `X-User-Id` (sin ella responde `400`). Las reservas en lista de espera o canceladas y las actividades ya terminadas no salen; el histórico es HU-21 (G3P-46). La web lo muestra en **Mis actividades**, con estado vacío que enlaza al catálogo y tarjetas que abren la ficha.

```bash
curl http://127.0.0.1:3001/api/v1/me/events -H 'X-User-Id: usr_mock_010'
```

HU-21 (G3P-46): `GET /api/v1/me/events/history` devuelve `{ "eventos": [...] }` con las actividades concluidas en las que el usuario tuvo una reserva `confirmada` o `asistida`, ordenadas por inicio de la más reciente a la más antigua. No incluye reservas canceladas, en espera ni actividades futuras o canceladas. Requiere la cabecera `X-User-Id` (sin ella responde `400`). La pestaña **Histórico** muestra un mensaje si no hay registros; las fichas son de solo lectura, sin acciones de reserva, cancelación o edición.

```bash
curl http://127.0.0.1:3001/api/v1/me/events/history -H 'X-User-Id: usr_mock_010'
```

HU-11 (G3P-22 / G3P-97 / G3P-98): el modelo, la migración SQLite (`002_aforo_minimo_y_fecha_limite.sql`), el contrato (`contracts/eventos.ejemplo.json`), la API (`POST`/`GET`/`PATCH /api/v1/events`) y los formularios de publicación y edición admiten los campos opcionales `aforoMinimo` (entero `>= 1` y `<= aforoMaximo`) y `fechaLimiteInscripcion` (ISO-8601 con offset anterior al `inicio` del evento). Al alcanzarse o superarse `fechaLimiteInscripcion`, el evento cierra automáticamente nuevas inscripciones (`POST .../reservations`) y cancelaciones directas (`DELETE`/`PATCH .../reservations`), respondiendo `400` en español e inhabilitando ambas acciones en la interfaz web.

HU-16 (G3P-27 / G3P-105 / G3P-106): `POST /api/v1/events/{id}/reservations` comprueba en la misma transacción si el usuario ya tiene otra reserva `confirmada` en un evento abierto cuyo tramo `[inicio, fin)` se solapa con el solicitado; en caso de solapamiento responde `409 Conflict` con `{ "codigo": "solapamiento_horario", "mensaje": "Ya tienes una actividad reservada en este intervalo" }` sin modificar plazas ni crear reserva, y la interfaz web muestra ese aviso en la tarjeta, en la ficha y en la alerta global. Dos actividades consecutivas (una acaba exactamente cuando empieza la otra) sí se permiten.

HU-15 (G3P-26 / G3P-119, G3P-120, G3P-121 y G3P-122): cuando un titular con plaza `confirmada` cancela su inscripción por cualquiera de las rutas de cancelación (`DELETE`/`PATCH /api/v1/events/{id}/reservations`, `/api/v1/events/{id}/reservations/{reservaId}` o `/api/v1/reservations/{reservaId}`) y existen personas en lista de espera (`en_espera`), dentro de la misma transacción `BEGIN IMMEDIATE` el primer usuario de la cola (`turno #1`, por `unixepoch(creada_en) ASC, rowid ASC`) pasa automáticamente a `confirmada` sin liberar ni exponer la plaza al público general (`plazasDisponibles` permanece en `0` y la respuesta devuelve `plazaPromovida: true`). Si se ha superado `fechaLimiteInscripcion` o el evento ya comenzó, ninguna ruta cancela ni promueve (`400`). La interfaz web detecta la transición de `en_espera` a `confirmada` al sincronizar `/api/v1/me/reservations` y muestra el aviso y el estado de plaza confirmada.

HU-05 (G3P-75): los municipios y códigos postales que entiende el buscador están en `apps/api/src/domain/ubicaciones.ts`, con sus coordenadas. `resolverUbicacion(texto)` convierte un municipio (sin distinguir mayúsculas ni tildes) o un código postal de 5 cifras en `lat` y `lng`, o devuelve `null` si no lo conoce. Las coordenadas son el centro aproximado de cada municipio, y un código postal se resuelve al centro de su municipio. Los municipios de `data/eventos.json` usan las mismas coordenadas que la semilla.

HU-05 (G3P-76): `GET /api/v1/events?ubicacion=<municipio o código postal>&radioKm=<km>` devuelve `{ "eventos": [...], "busqueda": { "ubicacion", "radioKm" } }` con los eventos activos cuya instalación está a `radioKm` o menos del punto buscado. Cada evento añade `distanciaKm` (línea recta, un decimal). Se combina con `deporte`, `nivel` y `campus`; sin `ubicacion` ni `radioKm` el catálogo responde como siempre. Un municipio o código postal desconocido, un radio 0, negativo, no numérico o mayor de 100 km, o un `radioKm` sin `ubicacion`, responden `400` con `{ "codigo", "mensaje" }` (`ubicacion_desconocida`, `radio_invalido`, `ubicacion_requerida`).

```bash
curl "http://127.0.0.1:3001/api/v1/events?ubicacion=Alcorc%C3%B3n&radioKm=5"
```

HU-05 (G3P-77): el catálogo web tiene un buscador con **Municipio o código postal**, **Radio (km)** (5 por defecto) y el botón **Buscar**. Con una búsqueda activa, la lista muestra los resultados con su distancia en cada tarjeta, se sigue pudiendo filtrar por deporte y nivel, y **Quitar búsqueda** vuelve al catálogo completo.

HU-05 (G3P-78): el buscador valida antes de llamar a la API (ubicación vacía, radio 0, negativo, no numérico o mayor de 100 km) y muestra el motivo en un aviso. Un municipio desconocido muestra el mensaje de la API. Si no hay actividades dentro del radio, la lista explica que no hay resultados y ofrece **Quitar búsqueda**. `contracts/eventos.ejemplo.json` recoge el ejemplo de petición, respuesta y errores (`ejemploBusquedaUbicacion`).

HU-06 (G3P-17 / G3P-93, G3P-94 y G3P-95): el catálogo web y `GET /api/v1/events` admiten filtrado combinable por días específicos de la semana (`?dias=sabado,domingo`, valores `lunes`..`domingo`) y franja horaria (`?franja=manana|tarde|noche`, en hora local de Madrid: **Mañana (08:00 - 13:00)**, **Tarde (13:00 - 19:00)** y **Noche (19:00 - 23:00)**). Se combina con deporte, nivel, búsqueda por texto y búsqueda por ubicación; valores no válidos en la API responden `400`.

```bash
curl "http://127.0.0.1:3001/api/v1/events?dias=sabado,domingo&franja=manana"
```

HU-18 (G3P-84 y G3P-85): al arrancar con `npm start`, la API revisa cada 60 s (y una vez al arrancar) qué reservas `confirmada` de eventos `abierta` empiezan dentro de 24 h o menos, y guarda para cada una un aviso `recordatorio_24h` en la tabla `notificaciones` (migración `003_notificaciones.sql`, identificadores `ntf_`). El aviso lleva el título del evento, la fecha y hora de inicio en hora de Madrid (aunque el contenedor corra en UTC), el punto de encuentro, el lugar y el material, o «No hace falta material específico» si no hay. `UNIQUE (reserva_id, tipo)` impide que dos ciclos o dos procesos generen dos avisos para la misma reserva. No se envían correos ni notificaciones push: el aviso se consulta en la API.

`GET /api/v1/me/notifications` devuelve `{ "notificaciones": [...] }` con los recordatorios del usuario de eventos que aún no han empezado, ordenados por `inicio`; cuando el evento empieza, el aviso deja de salir. El usuario llega en la cabecera `X-User-Id` (sin ella responde `400` con `mensaje`). La forma está en `contracts/notificaciones.ejemplo.json`.

```bash
curl http://127.0.0.1:3001/api/v1/me/notifications -H 'X-User-Id: usr_mock_010'
```

HU-19 (G3P-124): `GET /api/v1/events/{id}/calendar.ics` descarga el evento en formato iCalendar (RFC 5545) para importarlo en Google Calendar, Apple Calendar u Outlook. Solo lo obtiene el usuario de la cabecera `X-User-Id` con reserva `confirmada`: sin cabecera responde `400`, si el evento no existe `404`, si está cancelado `409` y si el usuario no tiene plaza confirmada (lista de espera, cancelada o sin reserva) `403`, siempre con `{ "mensaje" }`. La respuesta `200` es `text/calendar; charset=utf-8` con `Content-Disposition: attachment; filename="healthy-life-<titulo>.ics"`. El archivo lleva el título (`SUMMARY`), la ubicación (`LOCATION`: instalación, dirección y municipio, y `GEO` con las coordenadas), el inicio y el fin en UTC (`DTSTART`/`DTEND`, así cada calendario lo muestra en su hora local) y, en `DESCRIPTION`, el punto de encuentro, el material y la descripción. El `UID` es fijo por evento: si se vuelve a exportar, el calendario lo actualiza en vez de duplicarlo. Ejemplo en `contracts/calendario.ejemplo.ics`.

```bash
curl -OJ http://127.0.0.1:3001/api/v1/events/evt_001/calendar.ics -H 'X-User-Id: usr_mock_010'
```

HU-19 (G3P-125): con plaza confirmada en un evento abierto, la ficha del evento (debajo de **Cancelar inscripción**) y cada tarjeta de **Mis actividades** muestran **Exportar a calendario**, que descarga ese `.ics` con la cabecera `X-User-Id` y lo guarda como `healthy-life-<titulo>.ics`. Si falla, el botón avisa de que no se ha podido exportar y se puede reintentar. Debajo, **Añadir a Google Calendar** abre en otra pestaña la plantilla de Google Calendar con el título, el horario y la ubicación rellenos. No aparece en lista de espera, sin reserva, en eventos cancelados ni en el histórico.

G3P-33 deja el modelo en SQLite y G3P-34 el `POST /api/v1/events/{id}/reservations` con la transacción que evita el sobrecupo. G3P-18 incorpora el formulario de alta de actividades. El catálogo, las reservas y el alta web consumen esa API; la demo completa se levanta con Docker Compose.


