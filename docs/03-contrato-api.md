# Contrato de API del prototipo

> **Fuente de verdad para los tres proyectos.** Prefijo REST: `/api/v1`. JSON en `camelCase`. Errores y códigos: `CLAUDE.md` §6.
> Solo el agente de backend lo modifica, junto con el código. El archivo `contrato/openapi.json` lo genera FastAPI y debe coincidir con este documento.
> Los nombres y las formas siguen a `referencia/openapi.yaml`; aquí solo está lo que el prototipo implementa.

## 1. Autenticación

| Mecanismo | Quién | Cómo |
|---|---|---|
| Sin credencial | Cualquier persona | Endpoints marcados **público** (BR-01) |
| `Authorization: Bearer <JWT de Supabase Auth>` | pasajero, jefe, Secretaría, administrador | El backend valida el JWT con la configuración del proyecto Supabase (clave/JWKS vigente que indique su panel) y lee `rol` y `empresa_id` de `perfil_usuario`. Usuario inactivo → 401 |
| `X-Clave-Fuente: <clave>` | Fuente GPS de una empresa | Solo en `POST /ingesta/posiciones`. Se compara el hash SHA-256 |

El jefe **nunca** envía `empresaId`: sale del token. Un recurso de otra empresa responde **404**.

## 2. Endpoints REST

Leyenda de acceso: **P** público · **U** pasajero con sesión · **J** jefe · **S** Secretaría · **A** administrador. `A` es superconjunto de gestión, salvo ingesta y avisos (publica con origen `aplicativo`).

### 2.1 Consulta pública

| Método y ruta | Acceso | Descripción | HU |
|---|---|---|---|
| `GET /salud` | P | `{ "estado": "ok" }`, sin consultar la BD | — |
| `GET /rutas/cercanas?lat&lng&radioM?` | P | Rutas con trazado a menos de `radioM` (defecto: parámetro `radio_busqueda_m`). Si no hay: `rutas: []` + `paraderoMasCercano` | P01 |
| `GET /rutas` | P | Todas las rutas activas (resumen con servicios) | P01 |
| `GET /rutas/{rutaId}` | P | Detalle: trazado GeoJSON, paraderos ordenados, servicios, avisos vigentes | P02 |
| `GET /rutas/{rutaId}/horarios` | P | Horarios por servicio y tipo de día | P03 |
| `GET /rutas/{rutaId}/frecuencias` | P | Frecuencias por servicio, tipo de día y franja | P04 |
| `GET /rutas/{rutaId}/busetas` | P | Busetas activas de la ruta (respaldo REST del WebSocket) | P05 |
| `GET /paraderos/cercanos?lat&lng&radioM?&rutaId?` | P | Paraderos cercanos | P01 |
| `GET /paraderos/{paraderoId}/eta?rutaId&servicioId?` | P | ETA por servicio | P06 |
| `POST /viajes/planificar` | P | Opciones directas (máx. `max_opciones_viaje`) | P07 |
| `GET /busqueda/rutas?q` | P | Por nombre, código público o interno, sin tildes | P08 |
| `GET /busqueda/hitos?q` | P | Hitos, barrios y sectores con alias | P09 |
| `GET /hitos/{hitoId}/rutas` | P | Rutas a menos de `radio_hito_m`; sin cobertura → `cobertura:false` + paradero más cercano | P09 |
| `GET /avisos?rutaId?` | P | Avisos vigentes (empresa, movilidad, aplicativo) | J05, SM05, A05 |
| `GET /empresas` | P | Lista pública de empresas | — |

Cada consulta pública registra un `evento_uso` anónimo **sin bloquear** la respuesta (RD-17).

### 2.1.1 Perfil (cualquier usuario con sesión)

| Método y ruta | Descripción |
|---|---|
| `GET /yo` | `{ "usuarioId": "…", "correo": "…", "rol": "jefe_operaciones", "empresaId": "…", "empresaNombre": "Sideral" }` (`empresaId` y `empresaNombre` solo para el jefe). 401 si el token es inválido o el usuario está inactivo |

### 2.2 Pasajero con sesión (U)

| Método y ruta | Descripción | HU |
|---|---|---|
| `GET /favoritos` · `POST /favoritos` · `DELETE /favoritos/{id}` | Ruta **o** paradero; repetido → 200 con el existente; ruta dada de baja → `disponible:false` | P10 |
| `GET /alertas-llegada` · `POST /alertas-llegada` · `DELETE /alertas-llegada/{id}` | `{rutaId, paraderoId, distanciaAvisoM?}`; repetida → 409 `CONFLICTO_NEGOCIO` | P11 |

Sin sesión → 401 `NO_AUTENTICADO` con mensaje "Inicia sesión para guardar".

### 2.3 Jefe de operaciones (J)

| Método y ruta | Descripción | HU |
|---|---|---|
| `GET /mis-servicios` | Servicios de ruta de su empresa (los asignó la Secretaría) | J01 |
| `GET /busetas` · `POST /busetas` · `PUT /busetas/{id}` | De su empresa. Número lateral único por empresa | J02 |
| `GET /conductores` · `POST /conductores` · `PUT /conductores/{id}` | Solo `nombre` y `codigo` | J02 |
| `PUT /servicios/{servicioId}/horarios` · `PUT /servicios/{servicioId}/frecuencias` | Reemplaza con `version`; valida cierre ≥ última salida y franjas sin solape | J02 |
| `GET /rodamientos?desde&hasta` · `POST /rodamientos` · `GET /rodamientos/{id}` · `PUT /rodamientos/{id}` | Borrador con `advertencias`; si la petición cambia la buseta o el conductor de un turno ya guardado (mismo `servicioId` + `horaSalida`) y no trae `confirmarReemplazo=true` → 409 `CONFLICTO_NEGOCIO` con la lista de turnos afectados (D-P15); fecha entre hoy y `dias_max_rodamiento_adelante`; uno por empresa y fecha | J01, J04 |
| `POST /rodamientos/{id}/publicar` · `POST /rodamientos/{id}/anular` | Publicar con solapamientos → 409 `CONFLICTO_NEGOCIO` con la lista | J04 |
| `POST /avisos` · `DELETE /avisos/{id}` | Origen `empresa`; retira solo los suyos | J05 |
| `GET /estadisticas/uso?desde&hasta` | Solo su empresa (ignora `empresaId`) | J06 |

### 2.4 Secretaría de Movilidad (S)

| Método y ruta | Descripción | HU |
|---|---|---|
| `POST /rutas` | `{nombre, tipoRecorrido:"circular"\|"lineal" (por defecto circular; solo se guarda, el simulador y el ETA siguen tratando todo como circular), rutaPrincipalId?, paraderoIds:[…ordenados], servicios:[{empresaId, codigoPublico?, codigoInterno?}], confirmarCompartida?}`. Trazado = línea que une los paraderos. Ruta ya asignada a otra empresa y sin `confirmarCompartida` → 409 `CONFLICTO_NEGOCIO` | SM01 |
| `PUT /rutas/{id}` | Edita con `version` | SM02 |
| `DELETE /rutas/{id}?version&confirmar?` | Con turnos futuros y sin `confirmar=true` → 409 con la lista; con `confirmar=true`: baja lógica, cancela turnos futuros | SM03 |
| `POST /rutas/{id}/servicios` · `DELETE /servicios/{id}` | Asigna o retira la ruta a una empresa | SM01 |
| `GET /paraderos` · `POST /paraderos` · `PUT /paraderos/{id}` · `DELETE /paraderos/{id}` | `{nombre, lat, lng}`; duplicado (mismo nombre a < 20 m) → 409; baja de uno usado por rutas → advierte con la lista | SM04 |
| `POST /hitos` | Alta de hito/barrio | SM04 |
| `POST /avisos` | Origen `movilidad`; `{tipoCambio: cierre\|desvio\|obra\|condicion, titulo, cuerpo, rutaIds[], paraderoIds[], desde?, hasta?}` | SM05 |

### 2.5 Administrador (A)

| Método y ruta | Descripción | HU |
|---|---|---|
| `GET /admin/usuarios?correo?` · `POST /admin/usuarios` · `PUT /admin/usuarios/{id}` | Crear en Supabase Auth + `perfil_usuario`; jefe exige `empresaId`; no se puede quitar el rol al último administrador | A01 |
| `GET /admin/roles` | Solo lectura (4 roles fijos) | A02 |
| `GET /admin/empresas` · `POST /admin/empresas` · `PUT /admin/empresas/{id}` | Con `version` | A03 |
| `GET /admin/empresas/{id}/credenciales-gps` · `POST …/credenciales-gps` · `DELETE /admin/credenciales-gps/{id}` | La clave se devuelve **una sola vez** al crearla; en BD solo el hash | A03 |
| `GET /admin/parametros` · `PUT /admin/parametros/{clave}` | Con mínimo y máximo; caché ≤ 60 s | A04 |
| `POST /avisos` | Origen `aplicativo` | A05 |
| `GET /estadisticas/uso?desde&hasta&empresaId?` | Todas las empresas | J06 |
| `GET /demo/estado` · `POST /demo/escenarios` | **Solo con `MODO_DEMO=true`** (si no, 404). Ver §4 | — |

### 2.6 Ingesta de posiciones (fuente GPS)

`POST /ingesta/posiciones` con `X-Clave-Fuente`. Cuerpo:

```json
{ "posiciones": [ { "numeroLateral": "2676", "lat": 5.07, "lng": -75.51, "velocidadKmh": 24.5, "rumbo": 130, "reportadaEn": "2026-10-27T07:15:02-05:00" } ] }
```

Respuesta `202`: `{ "aceptadas": 1, "descartadas": 0, "rechazadas": [ { "indice": 0, "motivo": "fuera_de_zona" } ] }`. Máximo 100 por lote. Motivos de rechazo: `coordenadas_invalidas`, `fuera_de_zona`, `fecha_futura` (> 60 s), `fecha_invalida`, `buseta_desconocida`. Una posición más antigua que la guardada se cuenta en `descartadas` (no es error). Una buseta sin turno vigente se guarda sin servicio y no aparece en ninguna ruta.

## 3. Formas de respuesta clave

**ETA** — `GET /paraderos/{id}/eta?rutaId=…` devuelve un resultado por servicio:

```json
{
  "paraderoId": "…", "rutaId": "…", "calculadoEn": "2026-10-27T08:05:10-05:00",
  "resultados": [
    { "servicioId": "…", "empresa": "Sideral", "codigoPublico": "39",
      "fuente": "gps", "etaSegundos": 240, "busetaNumeroLateral": "1544",
      "ultimaSenalHaceS": 3, "mensaje": null },
    { "servicioId": "…", "empresa": "Serviturismo", "codigoPublico": null,
      "fuente": "horario", "rango": { "minSegundos": 0, "maxSegundos": 240 },
      "mensaje": "Sin ubicación de busetas. Estimación por horario: cada 4 min. Esté pendiente de la siguiente buseta." },
    { "servicioId": "…", "empresa": "Socobuses", "fuente": "no_disponible",
      "mensaje": "El servicio ya cerró." }
  ]
}
```

`fuente` ∈ `gps` | `horario` | `no_disponible`. Reglas en `referencia/02-actividad-3-casos-de-uso.md` (diagrama D2) adaptadas a rutas circulares: distancia restante = `(progresoParadero − progresoBuseta) mod longitudCircuito`. Velocidad efectiva = velocidad reportada si ≥ 5 km/h; si no, `velocidad_default_kmh`.

**Buseta en vivo:**

```json
{ "busetaId": "…", "numeroLateral": "1544", "empresa": "Sideral", "servicioId": "…",
  "estado": "activa", "lat": 5.06, "lng": -75.51, "velocidadKmh": 33.2, "rumbo": 91,
  "reportadaEn": "2026-10-27T08:05:07-05:00" }
```

`estado` ∈ `activa` | `sin_senal` (posición más vieja que `umbral_posicion_obsoleta_s`) — la `sin_senal` va con `mensaje: "Ubicación no disponible. Última señal hace más de 60 s."`. `GET /rutas/{id}/busetas` agrega `seguimientoDisponible` y `unidadesEnServicio`.

**Horarios** (`GET /rutas/{id}/horarios`): por servicio `estado` ∈ `completo` | `parcial` | `pendiente_actualizacion` y `tiposDiaPendientes: ["sabado"]`. Nunca se inventa un dato faltante.

**Rodamiento** (`POST|PUT /rodamientos`):

```json
{ "fecha": "2026-10-28",
  "turnos": [ { "servicioId": "…", "busetaId": "…", "conductorId": "…", "horaSalida": "06:00", "horaFinEstimada": "06:50" } ] }
```

Respuesta: `{ "rodamientoId": "…", "estado": "borrador", "version": 1, "turnos": [...], "advertencias": [ { "codigo": "solapamiento_buseta", "mensaje": "La buseta 1520 sale a las 06:40 y todavía está en el turno de las 06:00 a las 06:50.", "turnoIds": ["…","…"] } ] }`. Códigos de advertencia: `solapamiento_buseta`, `solapamiento_conductor`.

**Planificación** (`POST /viajes/planificar`): entrada `{ "origen": {"lat":…, "lng":…} | {"hitoId":"…"}, "destino": {…} }`; salida `{ "opciones": [ { "tipo":"directa", "rutaId":"…", "servicioId":"…", "paraderoOrigen":{…}, "paraderoDestino":{…}, "caminataMin":4, "esperaMin":6, "busMin":12, "totalMin":22 } ], "motivo": null, "paraderoMasCercano": null }`. Sin opciones: `opciones: []`, `motivo`, `paraderoMasCercano`.

## 4. WebSockets

| Ruta | Quién | Mensajes servidor → cliente |
|---|---|---|
| `/ws/rutas/{rutaId}` | P (sin token) | `{"tipo":"posiciones","rutaId":"…","calculadoEn":"…","busetas":[…forma de buseta en vivo…]}` en cada ciclo del simulador/ingesta; `{"tipo":"senal_perdida","numeroLateral":"…"}`; `{"tipo":"aviso_nuevo","avisoId":"…"}` |
| `/ws/notificaciones?token=<JWT>` | U | `{"tipo":"alerta_llegada","alertaId":"…","rutaId":"…","paraderoId":"…","distanciaM":300,"mensaje":"La buseta 1544 está a 300 m de tu paradero."}` |
| `/ws/notificaciones?token=<JWT>` | U | `{"tipo":"alerta_desvio","alertaId":"…","rutaId":"…","paraderoId":"…","busetaNumero":"1544","mensaje":"La buseta 1544 se desvió de su recorrido. Tu llegada puede cambiar."}` — una vez por episodio de desvío (D-P14) |

El cliente reconecta con espera creciente (1, 2, 4, 8 s, máx. 15 s) y, mientras no haya conexión, usa `GET /rutas/{id}/busetas` cada `intervalo_refresco_cliente_s`. Si pasan más de 3 intervalos sin datos, marca la información como desactualizada (CT-08). El cliente puede enviar `"ping"`; el servidor responde `"pong"`.

## 5. Demo (solo `MODO_DEMO=true`, rol A)

`POST /demo/escenarios`:

| `tipo` | Parámetros | Efecto |
|---|---|---|
| `perder_senal` | `numeroLateral` o `empresaId` | Deja de emitir; tras el umbral pasa a `sin_senal` |
| `restaurar_senal` | igual | Vuelve a emitir |
| `desvio` | `numeroLateral`, `duracionS` | Se aparta del trazado más de `umbral_desvio_m` y regresa |
| `fijar_hora` | `hora: "HH:MM"` o `null` | Reloj simulado (`PuertoReloj`); `null` vuelve al reloj real |
| `acelerar` | `factor` (0.5–5) | Multiplica la velocidad simulada |
| `activar_gps_empresa` | `empresaId`, `activo` | Enciende/apaga a todas las busetas de la empresa |
| `reiniciar_simulacion` | — | Coloca las busetas en posiciones iniciales repartidas |

`GET /demo/estado` devuelve el reloj simulado, el factor, y por buseta: `emitiendo`, `ultimaPosicion`, `empresa`.

## 6. Parámetros globales usados (tabla `parametro_global`)

`radio_busqueda_m` (800), `radio_caminata_m` (1000; antes 500), `radio_hito_m` (300), `velocidad_default_kmh` (20), `umbral_posicion_obsoleta_s` (60), `intervalo_refresco_cliente_s` (5), `distancia_aviso_llegada_m` (300), `enfriamiento_alerta_min` (10), `umbral_desvio_m` (100), `longitud_max_aviso` (500), `max_opciones_viaje` (3), `dias_max_rodamiento_adelante` (15), `rango_max_estadisticas_dias` (365), `caja_ciudad` (provisional, validar con el mapa). Se eliminan `max_filas_excel`, `tamano_max_excel_mb`, `radio_transbordo_m` y `retencion_eventos_dias` (se descartan con el recorte de BD).

## 7. Precisiones del esqueleto (B0)

`contrato/openapi.json` se genera con `python backend/scripts/exportar_openapi.py` y una prueba (`test_openapi_json_publicado_esta_al_dia`) falla si se desactualiza. Todos los endpoints de este documento están declarados; **en B0 respondían `501 PENDIENTE`; desde B6 ninguno lo hace** (el código `PENDIENTE` ya no existe). Los endpoints protegidos responden `401 NO_AUTENTICADO` sin `Authorization` o con un token inválido, y `403 NO_AUTORIZADO` con un rol no permitido. Los WebSockets (`/ws/rutas/{rutaId}`, `/ws/notificaciones`) aceptan la conexión y solo contestan `"pong"` a `"ping"` (OpenAPI no describe WebSockets: el contrato es la §4).

Formas fijadas al declarar los esquemas (cuando este documento no las daba; las que vienen de `referencia/openapi.yaml` se marcan):
- `GET /salud` vive bajo el prefijo: `/api/v1/salud`. Los parámetros de ruta se llaman en el OpenAPI `ruta_id`, `paradero_id`, etc. (la URL no cambia).
- `GET /rutas/{id}` devuelve una forma plana (rutas circulares, D-P02): `id, nombre, tipoRecorrido, esVariante, servicios[], descripcion, rutaPrincipalId, longitudM, trazado` (GeoJSON `LineString`, `[lng, lat]`), `paraderos[{orden, paraderoId, nombre, lat, lng}]`, `avisos[]`, `version`. No usa `sentidos[]` del yaml de referencia.
- `POST /rutas` y `PUT /rutas/{id}` usan `paraderoIds` (no `sentidos[]`). `PUT` acepta `{nombre?, descripcion?, paraderoIds?, version}`.
- `DELETE /rutas/{id}`, `DELETE /servicios/{id}` y `DELETE /paraderos/{id}` reciben `version` (obligatoria) y `confirmar` como parámetros de consulta. *Supuesto:* el contrato solo nombraba `version` para rutas; se aplica la regla general de versión optimista.
- `GET /paraderos` (S/A) devuelve la lista de `Paradero`. `GET /empresas` (público) devuelve `[{id, nombre}]`.
- `GET /rutas/{id}/horarios` → `{tipoDiaHoy, servicios[{servicioId, empresaId, empresaNombre, codigoPublico, estado, horarios[], tiposDiaPendientes[], version}]}`; `GET …/frecuencias` → `{servicios[{…, frecuencias[{tipoDia, franjaInicio, franjaFin, minutosMin, minutosMax, nota}], version}]}` *(yaml de referencia)*.
- `GET /rutas/{id}/busetas` → `{seguimientoDisponible, unidadesEnServicio, calculadoEn, busetas[]}` con la forma de buseta en vivo de §3.
- `POST /viajes/planificar`: `Lugar` = `{lat, lng}` o `{hitoId}` (el texto libre queda fuera, D-P06). Opción: `{tipo:"directa", rutaId, servicioId, paraderoOrigen, paraderoDestino, caminataMin, esperaMin, busMin, totalMin}`.
- `POST /alertas-llegada` recibe `{rutaId, paraderoId, distanciaAvisoM?}`: no hay `sentido` porque todas las rutas son circulares (la BD guarda `circular`).
- `POST /avisos`: `{tipoCambio?, titulo, cuerpo, rutaIds[], paraderoIds[], desde?, hasta?}`; respuesta con `id, origen, empresaId, empresaNombre, titulo, cuerpo, desde, hasta, rutaIds, paraderoIds`.
- `GET /estadisticas/uso` → `{sinDatos, totalesPorTipo[], porRuta[], porDia[]}` *(yaml de referencia)*.
- Rodamiento: `{rodamientoId, fecha, estado, version, turnos[], advertencias[{codigo, mensaje, turnoIds}]}`; `PUT` acepta `confirmarReemplazo`; `publicar` y `anular` reciben `{version}`.
- `POST /admin/empresas/{id}/credenciales-gps` recibe `{nombre}` y devuelve la credencial más `clave` (única vez). `PUT /admin/parametros/{clave}` recibe `{valor, version}`.
- `POST /demo/escenarios` recibe `{tipo, numeroLateral?, empresaId?, duracionS?, hora?, factor?, activo?}` y devuelve el mismo `EstadoDemo` de `GET /demo/estado` (`{relojSimulado, factor, busetas[{numeroLateral, empresa, emitiendo, ultimaPosicion}]}`).

`tipoCambio` de los avisos (`cierre|desvio|obra|condicion`, opcional) se persiste en la columna `aviso.tipo_cambio` (text, nullable, con restricción a esos valores) y se devuelve en la respuesta del aviso. El caso de uso que lo escribe llega en B4/B5; en B0 el endpoint solo declara el campo.

## 8. Precisiones de B2 (consulta pública implementada)

Ya responden con lógica real (el resto sigue en `501` hasta su bloque): `GET /rutas/cercanas`, `GET /rutas`, `GET /rutas/{id}`, `GET /paraderos/cercanos`, `GET /empresas`, `GET /rutas/{id}/horarios`, `GET /rutas/{id}/frecuencias`, `GET /busqueda/rutas`, `GET /busqueda/hitos`, `GET /hitos/{id}/rutas`, `GET /avisos`.

- **Sin `DATABASE_URL` configurado** estos endpoints responden `503 SERVICIO_EXTERNO_NO_DISPONIBLE`; si la BD no contesta (tiempo de espera del pool), también `503` con `reintentable: true`. `GET /salud` nunca consulta la BD.
- **Eventos de uso (RD-17):** `rutas/cercanas`, `rutas` y `paraderos/cercanos` registran `mapa`; `rutas/{id}` → `detalle_ruta`; `…/horarios` → `horarios`; `…/frecuencias` → `frecuencias`; las tres búsquedas → `busqueda`. Se insertan después de responder, sin usuario ni coordenadas, y un fallo al registrar nunca afecta la respuesta. Una consulta con error (404, 400) no registra evento. `GET /empresas` y `GET /avisos` no registran.
- **`GET /rutas/cercanas`:** `distanciaM` de cada ruta es la distancia mínima del punto al trazado; orden ascendente. Sin rutas en el radio: `rutas: []` y `paraderoMasCercano` (el paradero activo más cercano de toda la red).
- **`GET /rutas` y `GET /rutas/{id}`** solo devuelven rutas `activo`; una ruta dada de baja responde `404`. `distanciaM` es `null` en estos dos. `avisos` del detalle son los vigentes que afectan la ruta o alguno de sus paraderos.
- **`GET /avisos`:** avisos con `estado = activo`, `desde ≤ ahora` y `hasta` vacío o futuro (según `PuertoReloj`, así respeta el reloj simulado). Con `rutaId`: los que afectan esa ruta o alguno de sus paraderos. Incluye `tipoCambio`, `rutaIds` y `paraderoIds`.
- **Horarios:** `version` de cada servicio es `servicio_ruta.version` (supuesto: la edición de B4 reemplaza horarios o frecuencias con ese número y lo incrementa). `estado`: `completo` (los 3 tipos de día), `parcial`, `pendiente_actualizacion` (ninguno); `tiposDiaPendientes` lista los tipos sin dato en orden `lun_vie, sabado, dom_festivo`. `tipoDiaHoy` sale del reloj y de `FESTIVOS` (D-P11). La franja que termina a medianoche se devuelve como `"24:00"`.
- **Búsqueda:** el texto se normaliza (minúsculas, sin tildes, espacios colapsados) y se busca por *contiene*; rutas por nombre, código público o interno (el código exacto va primero), hitos por nombre o alias. Máximo 20 resultados. Texto vacío o solo espacios → `400 VALIDACION`.
- **`GET /hitos/{id}/rutas`:** rutas dentro de `radio_hito_m`, ordenadas por cercanía (`distanciaM` = distancia al hito); sin ninguna: `cobertura: false` y `paraderoMasCercano` respecto del hito. Hito inexistente o dado de baja → `404`.
- **Windows:** psycopg asíncrono no funciona con el bucle `Proactor` que uvicorn usa por defecto en Windows. Arranque: `uvicorn servidor:app --app-dir src --loop servidor:fabrica_bucle` (con `--reload` no hace falta, pero no estorba).

## 9. Precisiones de B3a (seguimiento, ETA e ingesta)

Ya responden con lógica real: `GET /rutas/{id}/busetas`, `GET /paraderos/{id}/eta`, `POST /ingesta/posiciones`. Siguen en `501`: WebSockets con difusión, `/demo/*`, `/yo` y el resto de B3b en adelante.

- **`GET /rutas/{id}/busetas`:** lista las busetas que tienen **turno publicado vigente** en esa ruta en este instante (según `PuertoReloj`) y una posición guardada para ese servicio. `estado = sin_senal` si la posición supera `umbral_posicion_obsoleta_s`, con `mensaje: "Ubicación no disponible. Última señal hace más de N s."`. `unidadesEnServicio` cuenta las busetas con turno vigente en la ruta (con o sin GPS); `seguimientoDisponible` es `true` si hay al menos una buseta con posición en la lista (Serviturismo, sin GPS, da `false`). Ruta inexistente o de baja → `404`. Registra evento `busetas_vivo`.
- **`GET /paraderos/{id}/eta?rutaId&servicioId?`:** un resultado por servicio no dado de baja de la ruta, en orden alfabético de empresa. `rutaId` es obligatorio (si falta → `400`). Paradero que no pertenece a la ruta, ruta inexistente o `servicioId` ajeno a la ruta → `404`. Con `fuente: horario`, `rango` es `{minSegundos: 0, maxSegundos: minutos_max × 60}` y `mensaje` sigue el patrón `«Sin ubicación de busetas.|Sin señal GPS en este momento.» Estimación por horario: cada N min|cada A a B min. Esté pendiente de la siguiente buseta.` Mensajes de `no_disponible`: «El servicio está suspendido.», «Información pendiente de actualización.», «Aún no inicia el servicio.», «El servicio ya cerró.», «Frecuencia no informada por la empresa.». Registra evento `eta`.
- **`POST /ingesta/posiciones`:** sin `X-Clave-Fuente`, o con una clave desconocida o revocada → `401 NO_AUTENTICADO`. La clave se compara por su hash SHA-256 y se actualiza `ultimo_uso`. Las coordenadas fuera de rango ya no producen `400` del lote entero: la posición se rechaza con `coordenadas_invalidas` y su `indice`. `fecha_invalida` = hora sin zona horaria. `fuera_de_zona` usa el parámetro `caja_ciudad`. Un lote vacío o de más de 100 posiciones → `400`.
- **Evento interno `posicion.aceptada`:** cada posición guardada se emite una vez (la consumirán el difusor WebSocket y el evaluador de alertas).
- **Limitación conocida (PENDIENTE):** el avance de una buseta se calcula proyectando su punto sobre el trazado; en un tramo que el circuito recorre dos veces (Villamaría, ida y vuelta por la misma vía) la proyección es ambigua y el ETA puede tomar el tramo equivocado.

## 10. Precisiones de B3b (tiempo real, simulador, demo, autenticación y perfil)

Ya responden con lógica real: `GET /yo`, `GET /demo/estado`, `POST /demo/escenarios`, `WS /ws/rutas/{rutaId}`. Todos los endpoints protegidos verifican ahora el token (ver abajo): sin token `401`, token inválido `401`, rol no permitido `403`; con el rol correcto responden su lógica o `501` si su bloque aún no existe.

- **Verificación del token:** el backend llama a `GET {SUPABASE_URL}/auth/v1/user` con el token del usuario y la clave `anon` (así sirve con claves de firma simétricas o asimétricas del proyecto) y lee `rol` y `empresa_id` de `perfil_usuario`. Perfil inexistente o `activo = false` → `401`. Si Supabase Auth no responde → `503`. El resultado se guarda en memoria 30 s (por huella SHA-256 del token). Requiere `SUPABASE_URL` y `SUPABASE_ANON_KEY` en `.env`.
- **`GET /yo`:** `empresaId` y `empresaNombre` solo vienen para el jefe; para los demás roles son `null`.
- **`/demo/*`:** solo rol administrador. Con `MODO_DEMO=false`, o sin base de datos, responden `404`. `POST /demo/escenarios` valida: `perder_senal`/`restaurar_senal` necesitan `numeroLateral` o `empresaId`; `desvio` necesita `numeroLateral` y `duracionS`; `acelerar` necesita `factor` (0.5 a 5; fuera de rango `400`); `activar_gps_empresa` necesita `empresaId` y `activo`; una buseta o empresa sin coincidencias → `404`. `fijar_hora` salta a esa hora **de hoy** y el reloj sigue corriendo desde ahí; también borra las posiciones guardadas (quedaban en otro "tiempo"). `reiniciar_simulacion` también las borra y reparte de nuevo las busetas. `GET /demo/estado` ordena las busetas por empresa y número lateral; `relojSimulado` es `null` con el reloj real.
- **Simulador (`MODO_DEMO=true` y BD configurada):** al arrancar crea, **si faltan**, el rodamiento publicado de hoy de cada empresa y el borrador de mañana de Sideral (lee `backend/supabase/semillas/datos.json`; docs/01 §2.7) y carga las busetas activas. Cada `SIM_INTERVALO_S` mueve cada buseta con turno vigente por el trazado (velocidad `SIM_VELOCIDAD_KMH` ± 5 km/h × factor, tope reportado 150) y llama a `registrar_posiciones`. Serviturismo no emite hasta `activar_gps_empresa`. Una buseta sin turno vigente no se mueve. Si la BD no responde al arrancar, la API arranca igual y el simulador reintenta prepararse cada 5 s (sin reiniciar el servidor); a medianoche asegura el rodamiento de demo del día nuevo (nunca pisa uno existente). Un escenario sin coincidencias relee primero las busetas activas; con la BD caída responde `503`. `activar_gps_empresa` también vale para las busetas de esa empresa que se agreguen después. `desvio` la desplaza `umbral_desvio_m + 60 m` de forma lateral durante `duracionS` y luego regresa.
- **`WS /ws/rutas/{rutaId}`:** al conectar envía una foto inicial `{"tipo":"posiciones","rutaId","calculadoEn","busetas":[…]}` (si la BD responde) y luego un mensaje del mismo tipo por cada ciclo con posiciones aceptadas en esa ruta (las posiciones de un mismo ciclo se agrupan en un solo mensaje). Un cliente caído o lento se descarta sin frenar el ciclo. `"ping"` → `"pong"`.
- **Siguen PENDIENTES en el WebSocket:** `senal_perdida` y `/ws/notificaciones` con token (`alerta_llegada` y `alerta_desvio`, B6): hoy ese socket solo responde ping/pong.

## 11. Precisiones de B4 (operación del jefe y avisos por rol)

Ya responden con lógica real: `GET /mis-servicios`, `GET|POST /busetas`, `PUT /busetas/{id}`, `GET|POST /conductores`, `PUT /conductores/{id}`, `PUT /servicios/{id}/horarios`, `PUT /servicios/{id}/frecuencias`, `GET|POST /rodamientos`, `GET|PUT /rodamientos/{id}`, `POST /rodamientos/{id}/publicar|anular`, `POST /avisos` y `DELETE /avisos/{id}`. Solo el rol jefe llega a la lógica de operación (los demás roles reciben `403`; sin token `401`). **Todo recurso de otra empresa responde `404`** (nunca `403`), incluidos los recursos referenciados dentro de un turno.

- **Busetas y conductores:** número lateral único por empresa (repetido → `409 CONFLICTO_NEGOCIO`); código de conductor único por empresa entre los activos. `PUT` con `version` desfasada → `409 CONFLICTO_VERSION` con `detalles.versionActual`. En los `PUT`, un campo omitido o `null` **no se modifica** (no hay forma de borrar la placa o el código; supuesto). Las busetas y conductores en `baja` no se listan. Cada `GET` lista solo lo de la empresa del token.
- **Horarios y frecuencias:** `version` es la de `servicio_ruta`; **cada `PUT` (de horarios o de frecuencias) la incrementa** y la devuelve, así que el panel debe usar la `version` de la última respuesta. Cada `PUT` **reemplaza todo** el conjunto del servicio. Validación (`400`): tipo de día repetido, primera salida posterior a la última, cierre anterior a la última salida; franjas con fin ≤ inicio, `minutosMax < minutosMin` o solapadas en un mismo tipo de día. Servicio inexistente, de baja o de otra empresa → `404`.
- **Rodamientos:** `fecha` entre hoy y `dias_max_rodamiento_adelante` (según `PuertoReloj`); formato inválido o fuera de rango → `400`; ya hay uno no anulado de la empresa para esa fecha → `409 CONFLICTO_NEGOCIO` (una fecha anulada puede volver a crearse). `horaFinEstimada` debe ser posterior a `horaSalida`; sin ella el solapamiento usa `duracion_estandar_min` del servicio (o 120 min). `advertencias` se calcula siempre al responder (turnos consecutivos, fin = salida, no se solapan; se evalúa buseta y conductor). **Solo un borrador se edita** (`PUT`) o se publica; una versión desfasada → `409 CONFLICTO_VERSION`. `PUT` reemplaza todos los turnos. Cambiar la buseta o el conductor de un turno ya guardado (mismo `servicioId` + `horaSalida`) sin `confirmarReemplazo=true` → `409 CONFLICTO_NEGOCIO` con `detalles.turnosAfectados[{turnoId, servicioId, horaSalida, busetaActual, busetaNueva, conductorActual, conductorNuevo}]` y el mensaje «La ruta ya tiene asignada la buseta N a las HH:MM. ¿Reemplazarla por la M?». `publicar` con solapamientos → `409 CONFLICTO_NEGOCIO` con `detalles.advertencias[{codigo, mensaje, turnoIds}]`. `anular` funciona desde borrador o publicado; un anulado → `409`. `GET /rodamientos?desde&hasta` acepta `AAAA-MM-DD` (otro formato → `400`) y ordena por fecha descendente.
- **`POST /avisos`:** J → `origen = empresa` con su empresa (solo `rutaIds` de rutas que su empresa opera, si no `404`; `paraderoIds` no permitidos → `400`); S → `movilidad`; A → `aplicativo` (puede ir sin rutas). `tipoCambio` solo se guarda con origen `movilidad`. `titulo` y `cuerpo` no vacíos; `cuerpo` ≤ `longitud_max_aviso`; `hasta` posterior a `desde`; `desde` por omisión es ahora; rutas o paraderos inexistentes → `404`; J y S deben indicar al menos una ruta (o paradero, S). Al publicar se difunde `{"tipo":"aviso_nuevo","avisoId"}` por `/ws/rutas/{rutaId}` de cada ruta afectada.
- **`DELETE /avisos/{id}`** (retirar = `estado: retirado`): J solo los de su empresa (otro aviso o de otra empresa → `404`); S solo los `movilidad` (otro → `403`); A cualquiera; ya retirado o inexistente → `404`.

## 12. Precisión: `empresaId` en los endpoints del jefe

Todos los endpoints de §11 (operación del jefe y edición de horarios/frecuencias) aceptan el parámetro de consulta opcional `empresaId`. El **jefe lo ignora** (siempre se usa la empresa de su token). El **administrador** (BR-07) debe indicarlo (si falta: `400`) y actúa como jefe de esa empresa; un recurso de otra empresa sigue dando `404`. Los roles pasajero y Secretaría reciben `403`. Los avisos no usan este parámetro (el administrador publica con origen `aplicativo`).

## 13. Precisiones de B5 (movilidad, administración y estadísticas)

Ya responden con lógica real: `POST|PUT|DELETE /rutas`, `POST /rutas/{id}/servicios`, `DELETE /servicios/{id}`, `GET|POST|PUT|DELETE /paraderos`, `POST /hitos` (rol Secretaría o administrador; jefe y pasajero `403`), todo `/admin/*` (solo administrador) y `GET /estadisticas/uso`.

- **Rutas:** `POST /rutas` valida: al menos 2 paraderos, sin repetir, todos existentes y activos (`404`); empresas existentes (`404`); una empresa no se repite; **más de un servicio exige `confirmarCompartida=true`** (si no, `409 CONFLICTO_NEGOCIO`); `rutaPrincipalId` debe ser una ruta activa que no sea variante (`400`). El trazado es la línea que une los paraderos en el orden dado y **vuelve al primero** (circuito, D-P02). Código público repetido en la empresa → `409`. `PUT /rutas/{id}` reemplaza trazado y paraderos si llega `paraderoIds`. Versión desfasada → `409 CONFLICTO_VERSION`.
- **`DELETE /rutas/{id}?version&confirmar?`:** con turnos futuros programados (rodamientos no anulados de hoy en adelante) y sin `confirmar=true` → `409` con `detalles.turnosFuturos[{turnoId, fecha, horaSalida, buseta}]` (máx. 50); con `confirmar=true`, baja lógica de la ruta y de sus servicios y cancelación de esos turnos (función SQL `dar_de_baja_ruta`).
- **`POST /rutas/{id}/servicios`:** la empresa ya opera la ruta → `409`; ya la opera otra empresa y no viene `confirmarCompartida=true` → `409`. **`DELETE /servicios/{id}?version&confirmar?`:** igual que la ruta, con sus turnos futuros; el servicio queda en `baja`.
- **Paraderos:** `GET /paraderos` lista los activos. Duplicado = mismo nombre (sin tildes ni mayúsculas) a menos de 20 m de otro activo → `409` (al crear y al editar). `DELETE /paraderos/{id}?version&confirmar?`: si lo usan rutas activas y no hay `confirmar=true` → `409` con `detalles.rutas[{rutaId, nombre}]`; la baja es lógica y **no quita el paradero de las rutas que ya lo tenían** (supuesto: la Secretaría debe editar esas rutas).
- **Usuarios:** `POST /admin/usuarios` crea la cuenta directamente en Supabase Auth con contraseña (ver §20; ya no se invita por correo). El correo se guarda en minúsculas; repetido → `409`; `jefe_operaciones` exige `empresaId` y los demás roles no pueden tenerlo (`400`). `PUT` cambia nombre, rol, empresa y `activo`; **no se puede quitar el rol ni desactivar al último administrador activo** (`409`). `GET /admin/usuarios?correo=` filtra por subcadena. `GET /admin/roles` devuelve los 4 roles con una lista informativa de permisos.
- **Empresas:** nombre único sin importar mayúsculas entre las activas (`409`); `PUT` con `version`.
- **Credenciales GPS:** la clave (aleatoria, 43 caracteres) solo aparece en la respuesta de creación; en BD queda su SHA-256. `DELETE` revoca (`activa=false`); una clave revocada deja de servir en `POST /ingesta/posiciones`.
- **Parámetros:** `PUT /admin/parametros/{clave}` exige número entre `minimo` y `maximo` (`400`); `caja_ciudad` exige un objeto con las mismas claves. La caché de lectura (≤ 60 s) puede tardar ese tiempo en reflejar el cambio. Clave desconocida → `404`; versión desfasada → `409`.
- **`GET /estadisticas/uso?desde&hasta&empresaId?`:** `desde ≤ hasta` y rango ≤ `rango_max_estadisticas_dias` (si no, `400`). El jefe ve **siempre su empresa** (ignora `empresaId`); el administrador ve todas o la que indique. `sinDatos` es `true` si las tres listas vienen vacías. Día calculado en hora de Bogotá. Cuenta eventos de rutas que la empresa opera (los eventos sin ruta solo cuentan en la vista de todas las empresas).

## 14. Precisiones de B6 (pasajero, alertas y planificación)

Ya responden con lógica real: `GET|POST|DELETE /favoritos`, `GET|POST|DELETE /alertas-llegada`, `POST /viajes/planificar` y `WS /ws/notificaciones?token=`. Con esto **ningún endpoint del contrato queda en `501`**.

- **Favoritos y alertas (rol pasajero):** sin token `401` con el mensaje «Inicia sesión para guardar.»; con otro rol `403`. `POST /favoritos` exige `ruta` + `rutaId` o `paradero` + `paraderoId` (no ambos; si no, `400`); ruta o paradero inexistente o de baja → `404`; repetido → **`200` con el existente** (nuevo → `201`). `disponible=false` si la ruta o el paradero se dio de baja después. `DELETE` de un favorito ajeno o inexistente → `404`.
- **`POST /alertas-llegada`:** el paradero debe pertenecer a la ruta (`404`); `distanciaAvisoM` por omisión es el parámetro `distancia_aviso_llegada_m`; ya hay una activa igual → `409 CONFLICTO_NEGOCIO`. `DELETE` la pasa a `desactivada` (no se borra) y permite crear otra igual. `GET` lista las no desactivadas.
- **Evaluación de alertas:** se ejecuta con cada posición aceptada (simulador o ingesta). Avisa `alerta_llegada` cuando la distancia restante `(progresoParadero − progresoBuseta) mod longitud` es ≤ `distanciaAvisoM` y pasaron `enfriamiento_alerta_min` desde el último aviso (esa alerta queda en estado `notificada`). Avisa `alerta_desvio` **una vez por episodio** cuando la buseta se aparta más de `umbral_desvio_m` (el episodio termina al volver a la ruta); mientras está desviada no se estima la llegada. Las alertas de Telegram (`telegram_chat_id`) se enviarán por el bot (B7).
- **`WS /ws/notificaciones?token=<JWT>`:** solo rol pasajero. Token ausente, inválido o de otro rol → el servidor cierra la conexión (código 1008) sin aceptar. Mensajes del servidor: `alerta_llegada` `{alertaId, rutaId, paraderoId, distanciaM, mensaje}` («La buseta N está a M m de tu paradero.») y `alerta_desvio` `{alertaId, rutaId, paraderoId, busetaNumero, mensaje}`. `"ping"` → `"pong"`. El token nunca se registra.
- **`POST /viajes/planificar`:** solo directas. Paraderos a ≤ `radio_caminata_m` del origen y del destino (punto o `hitoId`; hito inexistente `404`). Por cada ruta que tenga un paradero cercano al origen y otro distinto cercano al destino se toma el par de menor caminata y, **por cada servicio** de la ruta que esté `activo`, con horario hoy, dentro de su horario y con frecuencia en la franja actual, se calcula una opción (una ruta compartida da una opción por empresa). `caminataMin` = (metros al paradero de origen + metros desde el de destino) / 80; `esperaMin` = `minutos_max` de la franja / 2; `busMin` = ((progreso destino − progreso origen) mod longitud) / `velocidad_default_kmh`; todo redondeado a 1 decimal, ordenado por `totalMin` y cortado en `max_opciones_viaje`. Un servicio sin horario o sin frecuencia hoy no genera opción (no se inventa el dato). Sin opciones: `opciones: []`, `motivo` («No hay paraderos a menos de N m del origen.» / «… del destino.» / «No hay una ruta directa entre esos paraderos en este horario.») y `paraderoMasCercano` solo en los dos primeros casos. Registra evento `planificacion`.

## 15. Bot de Telegram (B7)

El bot no agrega endpoints REST: es un adaptador que llama a los mismos casos de uso. **Solo arranca si `TELEGRAM_BOT_TOKEN` existe** en `.env` (modo *polling*, dentro del *lifespan*); si el token es inválido o no hay red, la API sigue funcionando y se registra el error.

- **Menú** (`/start`): Rutas cerca de mí · ¿Cuándo llega? · Horarios · Avisos · Ayuda, con el aviso «Datos de ejemplo». `/ayuda` explica el bot, los datos de ejemplo y los 4 roles.
- **Rutas cerca de mí:** pide la ubicación con el botón de Telegram y usa `GET /rutas/cercanas` (radio fijo de 500 m) más los paraderos de cada ruta; «Encontré N rutas a menos de 500 m» y, por ruta, «Ruta X · paradero a N m» con los botones «Ver ruta» y «¿Cuándo llega?». La ubicación vive solo en memoria del chat **10 minutos** y nunca se guarda ni se registra.
- **¿Cuándo llega?:** usa el ETA de la ruta y el paradero elegidos. Con GPS: «próxima buseta en N min · Según el GPS · actualizado hace N s»; por horario: «⚠️ Sin señal GPS en este momento. Te doy un estimado por horario: sale cada N min aprox.»; si no hay dato, el mensaje del ETA.
- **Avisarme cuando esté cerca:** crea una alerta con `telegram_chat_id` (D-P08) a 300 m (`distancia_aviso_llegada_m`); repetida → «Ya tenías una alerta activa». El bot escribe primero cuando la buseta llega a la distancia o se desvía («⚠️ La buseta N se desvió de su recorrido. Tu llegada puede cambiar.», una vez por episodio).
- **Horarios / Avisos / texto libre:** horarios por ruta (de hoy), avisos vigentes (máx. 5) y reconocimiento de lugares en texto libre (§22); sin LLM. Sin coincidencia confiable, lo dice y vuelve al menú.
- Los botones de la conversación usan identificadores cortos por chat (Telegram limita `callback_data` a 64 bytes); si un botón vence se pide compartir de nuevo la ubicación.

## 16. Cierre (B8)

- **Estado final:** todos los endpoints de §2 y los WebSockets de §4 tienen lógica; no queda ningún `501`. `contrato/openapi.json` se regenera con `backend/scripts/exportar_openapi.py` y una prueba falla si se desactualiza.
- **Códigos de error vigentes:** `VALIDACION` 400, `NO_AUTENTICADO` 401, `NO_AUTORIZADO` 403, `NO_ENCONTRADO` 404, `CONFLICTO_VERSION` 409, `CONFLICTO_NEGOCIO` 409, `SERVICIO_EXTERNO_NO_DISPONIBLE` 503, `ERROR_INTERNO` 500 (`CONFLICTO_NEGOCIO` lleva la lista en `detalles`: `turnosAfectados`, `advertencias`, `turnosFuturos` o `rutas`; `CONFLICTO_VERSION` lleva `versionActual`).
- **Limitaciones conocidas del prototipo:** una sola instancia del servidor (WebSockets, episodios de desvío, estado del bot y del simulador viven en memoria); el avance de una buseta sobre tramos que el circuito recorre dos veces es ambiguo; `senal_perdida` por WebSocket no se emite (usar `sin_senal` de `GET /rutas/{id}/busetas`); el bot no se probó contra la red de Telegram.

## 17. Registro de pasajeros: `POST /yo`

El registro correo+contraseña lo hace la app móvil **directamente contra Supabase Auth** (con la `anon key`). Después llama a este endpoint, con el `access_token` de la cuenta recién creada, para crear su perfil de pasajero.

`POST /api/v1/yo` · `Authorization: Bearer <access_token de Supabase>` · `Content-Type: application/json`

```json
{ "nombre": "Ana María", "apellido": "Pérez", "celular": "+57 300-123 4567" }
```

- **201** perfil creado; **200** el perfil ya existía (se devuelve el existente, sin duplicar ni sobrescribir; el cuerpo enviado se ignora). Misma forma en ambos:

```json
{ "usuarioId": "…", "correo": "ana@correo.example", "rol": "pasajero", "empresaId": null, "empresaNombre": null,
  "nombre": "Ana María", "apellido": "Pérez", "celular": "3001234567" }
```
  `nombre`, `apellido` y `celular` pueden ser `null` en cuentas anteriores a esta función (las de demo).
- **400 `VALIDACION`**: `nombre` o `apellido` vacíos o de más de 60 caracteres; `celular` que no sea un móvil colombiano de 10 dígitos que empiece por 3. El campo con problema viene en `detalles` (`[{campo, motivo}]`).
- **401 `NO_AUTENTICADO`**: sin token, token inválido o vencido, o perfil existente desactivado.
- **409 `CONFLICTO_NEGOCIO`**: el correo ya pertenece a otro perfil con distinto id (caso raro).
- **Reglas:** nombre y apellido se recortan y colapsan los espacios; el celular admite `+57`, `57`, espacios, guiones, puntos y paréntesis y se **normaliza a 10 dígitos** (`+57 300-123 4567` → `3001234567`). El correo sale del token (no se envía). **El rol siempre es `pasajero`**: cualquier `rol` o `empresaId` del cuerpo se ignora.
- **Por qué `POST /yo` y no un endpoint nuevo:** `/yo` es "el perfil de quien está logueado"; `GET` lo lee y `POST` lo crea la primera vez, sin inventar rutas. `GET /yo` sigue exigiendo que el perfil exista (si no, `401`), por eso la app debe llamar a `POST /yo` justo después de registrarse o iniciar sesión por primera vez.
- **Requiere la migración `0006_perfil_pasajero.sql`** (agrega `apellido` y `celular` a `perfil_usuario`, con `celular` restringido a `^3[0-9]{9}$`). Sin ella, `POST /yo` responde `500`.

**Actualización:** `GET /yo` devuelve ahora la misma forma que `POST /yo`: además de `usuarioId, correo, rol, empresaId, empresaNombre` trae `nombre`, `apellido` y `celular` (`null` en cuentas demo o sin datos). `empresaId` y `empresaNombre` siguen viniendo solo para el jefe. Requiere la migración 0006 (ya aplicada en la BD de desarrollo).

## 18. Planificación: tiempo en bus con el avance secuencial (corrección)

`busMin` de `POST /viajes/planificar` sale del **avance secuencial** de cada parada (función SQL `progresos_paraderos_ruta`, la misma regla de `progreso_paradero`): recorrido = `(avance destino − avance origen) mod longitud del circuito`, dividido por `velocidad_default_kmh`. Si la ruta pasa **dos veces** por un paradero (ida y vuelta por la misma vía, como Villamaría) se prueban todos los pases y se toma el de menor recorrido; dos paraderos distintos nunca dan un viaje de ~0 m (se descartan recorridos < 1 m). Sin cambios en el esquema de la respuesta.

## 19. Planificación: motivo con código y alternativas (aditivo)

`POST /viajes/planificar` agrega dos campos **opcionales** a la respuesta (los clientes anteriores los ignoran sin problema); `motivo` y `paraderoMasCercano` siguen igual.

- `motivoCodigo` (`null` si hay opciones): `sin_paraderos_origen` · `sin_paraderos_destino` · `sin_ruta_directa` · `sin_servicio_en_horario`.
  - `sin_paraderos_origen` / `sin_paraderos_destino`: ningún paradero a ≤ `radio_caminata_m` de ese punto; `paraderoMasCercano` es el más cercano a ese punto.
  - `sin_ruta_directa`: hay paraderos cerca del origen y del destino, pero **ninguna ruta pasa por ambos**. `paraderoMasCercano` es el paradero más cercano al origen y `alternativas` lista las rutas que sí pasan cerca de cada punto.
  - `sin_servicio_en_horario`: hay rutas que conectan, pero ningún servicio activo opera ahora (horario o frecuencia). `alternativas: []`.
- `alternativas`: `[ { "lado": "origen"|"destino", "rutaId": "…", "rutaNombre": "El Cable", "paradero": { "paraderoId", "nombre", "lat", "lng", "distanciaM" } } ]` — una por ruta y lado, con el paradero de esa ruta más cercano al punto; ordenadas por `distanciaM` y máximo 5 por lado. Solo viene con `sin_ruta_directa`.

Ejemplo (sin ruta directa):
```json
{ "opciones": [], "motivoCodigo": "sin_ruta_directa",
  "motivo": "Hay paraderos cerca del origen y del destino, pero ninguna ruta los conecta directamente.",
  "paraderoMasCercano": { "paraderoId": "…", "nombre": "Paradero El Cable 2", "lat": 5.0632, "lng": -75.4966, "distanciaM": 205.0 },
  "alternativas": [
    { "lado": "origen",  "rutaId": "…", "rutaNombre": "El Cable",   "paradero": { "paraderoId": "…", "nombre": "Paradero El Cable 2", "lat": 5.0632, "lng": -75.4966, "distanciaM": 205.0 } },
    { "lado": "destino", "rutaId": "…", "rutaNombre": "Villamaría", "paradero": { "paraderoId": "…", "nombre": "Villamaría", "lat": 5.045, "lng": -75.5151, "distanciaM": 90.0 } } ] }
```
El texto de `motivo` no debe usarse para decidir lógica: usar `motivoCodigo`.

## 20. Alta de usuarios por el administrador: contraseña (reemplaza la invitación por correo)

`POST /api/v1/admin/usuarios` (solo administrador) ya no usa `/auth/v1/invite` (fallaba con «Email address is invalid» sin SMTP propio). Crea la cuenta con la API Admin de Supabase (`POST {SUPABASE_URL}/auth/v1/admin/users` con `email`, `password` y `email_confirm: true`, con la clave de servicio, solo en el backend) y luego la fila de `perfil_usuario`.

Cuerpo de entrada:
```json
{ "correo": "ana@empresa.example", "nombre": "Ana Gómez", "rol": "jefe_operaciones", "empresaId": "…", "contrasena": "Clave-segura-1" }
```
- `contrasena` es **opcional**, de 8 a 72 caracteres. Si no viene, el servidor genera una segura de 16 caracteres.
- El resto no cambia: `rol` ∈ `pasajero|jefe_operaciones|secretaria_movilidad|administrador`; `jefe_operaciones` exige `empresaId` y los demás roles no pueden tenerlo; el correo se guarda en minúsculas.

Respuesta **201** (el `Usuario` de siempre más `contrasena`):
```json
{ "id": "…", "correo": "ana@empresa.example", "nombre": "Ana Gómez", "rol": "jefe_operaciones", "empresaId": "…",
  "activo": true, "version": 1, "contrasena": "Clave-segura-1" }
```
- **`contrasena` se devuelve UNA sola vez**, solo en esta respuesta (la escriba el administrador o la genere el servidor). No se guarda en el backend, no se vuelve a devolver (ni `GET /admin/usuarios`, ni `PUT`) y no se registra en logs. El administrador debe compartirla en privado; el panel debe mostrarla con esa advertencia.
- **400 `VALIDACION`**: correo inválido, rol inválido, empresa faltante o sobrante, contraseña fuera de 8 a 72 caracteres (el mensaje nunca repite la contraseña), o contraseña rechazada por Supabase como débil.
- **401 / 403**: sin sesión / rol distinto de administrador (nada llega a Supabase).
- **404 `NO_ENCONTRADO`**: la `empresaId` no existe.
- **409 `CONFLICTO_NEGOCIO`**: el correo ya está registrado (en perfiles o en Supabase Auth).
- **503 `SERVICIO_EXTERNO_NO_DISPONIBLE`**: Supabase no responde, rechazó la creación (p. ej. correo inválido para Supabase) o falta `SUPABASE_SERVICE_ROLE_KEY`. Si Supabase creó la cuenta pero falla el perfil, el backend intenta borrar la cuenta recién creada para no dejarla huérfana y responde `500`.

## 21. Búsqueda de hitos: más resultados posibles y orden

Sin cambios de forma. `GET /busqueda/hitos?q=` ahora ordena: nombre **exacto**, luego los que **empiezan** con el texto, luego el resto alfabéticamente (máximo 20). Hay barrios y sectores como hitos (tipo `barrio` o `sector`, ver `docs/01` §2.3), también válidos como origen o destino de `POST /viajes/planificar` (`hitoId`).

## 22. Bot: reconocimiento de lugares en texto libre

Sin cambios en la API REST. El bot reconoce hitos, barrios y rutas en lo que escribe el pasajero así (la intención —«horarios», «avisos», «cuándo llega», «cerca de»— y el lugar se reconocen por separado, con el mismo reconocedor en todas las pantallas):

1. Normaliza (minúsculas, sin tildes, signos fuera) y prueba **frases de la más larga a la más corta** («caserío la enea» antes que «la enea» antes que «enea»), sin descartar palabras que sean parte del nombre.
2. Coincidencia por **palabra completa**, nunca por subcadena dentro de una palabra: **nombre exacto → alias exacto → palabras completas dentro del nombre o alias → rutas** (por nombre o código).
3. Si hay **varios lugares posibles y ninguno exacto** (p. ej. «santa»), pregunta «¿A cuál te refieres?» con hasta 5 botones; nunca elige uno al azar.
4. Sin coincidencia confiable: «No te entendí…»; no inventa un lugar parecido.
5. Con una intención y un lugar: «horarios de la enea» (horarios de las rutas que pasan por el lugar), «avisos de la enea» (avisos de esas rutas), «cuándo llega a la enea» y «rutas cerca de la enea» (rutas a ≤ 500 m del lugar; el lugar no se guarda como ubicación del pasajero). «Rutas cerca de mí» sigue pidiendo la ubicación.

`GET /busqueda/hitos`: el orden ahora trata un alias exacto como coincidencia exacta (q=`enea` devuelve «La Enea» antes que «Caserío La Enea»).

## 23. Crear una ruta tocando puntos en el mapa: `POST /rutas/desde-puntos`

Nuevo endpoint (aditivo: `POST /rutas` con `paraderoIds` no cambia). Rol Secretaría de Movilidad o administrador. Cada punto se vuelve un paradero de la ruta, en el orden enviado.

`POST /api/v1/rutas/desde-puntos` · `Authorization: Bearer <token>` · `Content-Type: application/json`

```json
{ "nombre": "Fátima a Chipre",
  "puntos": [
    { "lat": 5.052476, "lng": -75.497089, "nombre": "Fátima" },
    { "lat": 5.0617019, "lng": -75.5079102 },
    { "lat": 5.0701278, "lng": -75.5179314 },
    { "lat": 5.07655, "lng": -75.525721, "nombre": "Chipre" } ],
  "servicios": [ { "empresaId": "…", "codigoPublico": "77" } ],
  "confirmarCompartida": false }
```
- `puntos`: de 2 a **30** (antes 60; ver §24), en el orden tocado. `lat` y `lng` obligatorios; `nombre` opcional (máx. 120).
- `servicios`, `confirmarCompartida` y `rutaPrincipalId` igual que en `POST /rutas` (un servicio por empresa; más de una empresa exige `confirmarCompartida=true`). No se crean horarios ni frecuencias: el jefe los registra después.

**201**: la misma forma que `GET /rutas/{id}` (`id, nombre, tipoRecorrido:"circular", servicios[], longitudM, version:1, trazado` GeoJSON `LineString` `[lng, lat]`, `paraderos[{orden, paraderoId, nombre, lat, lng}]`, `avisos:[]`):
```json
{ "id": "…", "nombre": "Fátima a Chipre", "tipoRecorrido": "circular", "version": 1, "longitudM": 15865.0,
  "servicios": [ { "servicioId": "…", "empresaId": "…", "empresaNombre": "Sideral", "codigoPublico": "77" } ],
  "paraderos": [ { "orden": 1, "paraderoId": "…", "nombre": "Fátima", "lat": 5.052476, "lng": -75.497089 },
                 { "orden": 2, "paraderoId": "…", "nombre": "Paradero Fátima a Chipre 1", "lat": 5.0617019, "lng": -75.5079102 },
                 { "orden": 3, "paraderoId": "…", "nombre": "Paradero Fátima a Chipre 2", "lat": 5.0701278, "lng": -75.5179314 },
                 { "orden": 4, "paraderoId": "…", "nombre": "Chipre", "lat": 5.07655, "lng": -75.525721 } ],
  "trazado": { "type": "LineString", "coordinates": [ [-75.497067, 5.052497], "… cientos de vértices que siguen las calles …", [-75.497067, 5.052497] ] },
  "avisos": [], "version": 1 }
```

**Reglas**
- **Paraderos nuevos:** cada punto crea un paradero con `direccion = "Paradero de ejemplo (ficticio)"` (la marca de las semillas; no hay columna `ficticio`). Nombre: el del punto, o si falta **«Paradero <NombreRuta> N»** (el patrón de las semillas, p. ej. «Paradero La Enea 1»); `N` cuenta solo los paraderos nuevos sin nombre. No se nombra a partir de barrios cercanos (los barrios son puntos representativos, no hitos exactos).
- **Reutilización:** si un punto está a ≤ `radio_reuso_paradero_m` (parámetro global, 20 m por omisión; 0 = nunca reutilizar) de un paradero activo, se **reutiliza** ese paradero (un paradero puede estar en varias rutas): se usa su nombre y su ubicación real, y el `nombre` del punto se ignora. Un paradero no se repite dentro de la misma ruta: si ya se usó, ese punto crea uno nuevo.
- **Trazado circular (D-P02):** sigue **calles reales** (OSRM, ver §24) entre paraderos consecutivos y **vuelve al primero**; `longitudM` es la longitud de esa geometría real, cierre incluido. Por eso el último punto no puede coincidir con el primero. El avance de cada paradero lo calcula la función existente `progresos_paraderos_ruta` (secuencial, creciente, < `longitudM`), que usan el ETA y el planificador.
- **Atomicidad:** paraderos nuevos, ruta, trazado, secuencia de paradas y servicios se crean en **una sola transacción**.
- Registra el mismo evento de uso que el resto de la API (no hay auditoría adicional en el proyecto).

**Errores**
- **400 `VALIDACION`**: menos de 2 o más de 30 puntos; nombre de ruta de menos de 2 caracteres; `lat`/`lng` ausentes o no numéricos; y, con `detalles` por índice, `[{"campo":"puntos[1]","motivo":"fuera_de_zona"}]` (fuera de `caja_ciudad`), `coordenadas_invalidas`, `duplicado_consecutivo` (dos puntos seguidos a < 10 m: se rechazan, no se fusionan) o `ultimo_igual_al_primero` (a < 10 m del primero, con más de 2 puntos).
- **401** sin token · **403** jefe o pasajero.
- **404 `NO_ENCONTRADO`**: alguna empresa no existe.
- **409 `CONFLICTO_NEGOCIO`**: ya existe una ruta activa con ese nombre (sin distinguir tildes ni mayúsculas); más de una empresa sin `confirmarCompartida`; código público ya usado por la empresa.

## 24. Trazado por calles reales (OSRM) en `POST /rutas/desde-puntos`

Cambia **solo cómo se dibuja la línea**; el resto del contrato (201 con la ruta completa) sigue igual y los paraderos son exactamente los puntos tocados (o el paradero existente reutilizado).

- **Servicio:** `GET {OSRM_URL}/route/v1/driving/{lng1},{lat1};{lng2},{lat2}?overview=full&geometries=geojson`. `OSRM_URL` (variable de entorno, por defecto el demo público `https://router.project-osrm.org`, sin API key); vacío = sin OSRM (todo en línea recta, con aviso).
- **Un par por llamada:** cada par consecutivo de paraderos **y el cierre último→primero** (ruta circular). Las geometrías se concatenan en orden sin duplicar el punto de unión, y la línea queda cerrada (último vértice = primero). OSRM ajusta cada punto a la calle más cercana (unos metros): los paraderos quedan sobre el trazado a pocos metros y su avance sigue calculándose con `progresos_paraderos_ruta`.
- **Respaldo en recta por tramo:** timeout de 5 s por llamada; si OSRM no responde, devuelve error o `NoRoute` en un par, **solo ese tramo** va en línea recta. La creación **nunca falla por esto**. El `201` lo informa en `avisos` (aviso **no persistido**, `origen: "aplicativo"`, `id` nuevo en cada respuesta, no aparece en `GET /avisos`): `{"titulo":"Trazado parcialmente en línea recta","cuerpo":"Tramo 3→4 sin ruta real, se usó línea recta."}` o, con varios, `"Tramos sin ruta real, se usó línea recta: 2→3, 4→1."` (paradas numeradas desde 1; `4→1` es el cierre). Si no hay ningún tramo en recta no se agrega nada. También queda en los registros del servidor, sin coordenadas.
- **Cortesía con el servidor demo compartido:** llamadas **secuenciales** con una pausa mínima de **0,2 s** entre ellas, `User-Agent` identificable (`BusetasApp-prototipo-clase/0.1 (proyecto academico; datos de ejemplo)`), presupuesto total de **25 s** (pasado ese tiempo los tramos que faltan van en recta) y **corte tras 3 fallos seguidos** (se asume servicio caído o saturado y el resto va en recta, para no esperar 5 s por tramo).
- **Máximo de puntos: 30 (antes 60).** Cada punto es una llamada; con 30 son 30 llamadas ≈ 10 s en un caso normal (0,2 s de pausa más la latencia de cada respuesta) y caben en el presupuesto de 25 s. Con 60 se pasaría casi siempre del presupuesto y los últimos tramos saldrían en recta. Las rutas de las semillas tienen de 9 a 12 paradas.
- `longitudM` es la de la geometría real; en la prueba Fátima → Chipre pasó de 8 300 m (recta) a unos 15 865 m (la vuelta por calle ya no es la recta de regreso).

## 25. Importar rutas desde un CSV (vista previa y confirmación)

Excepción a D-P06 pedida por Dylber. Rol Secretaría de Movilidad o administrador (jefe y pasajero `403`, sin token `401`). Una fila del archivo = un punto de una ruta, con coordenadas. Cada ruta se crea con la misma lógica de `POST /rutas/desde-puntos` (§23 y §24): paraderos nuevos o reutilizados a ≤ `radio_reuso_paradero_m`, trazado por calles con OSRM y validaciones por punto.

**Plantilla** (`GET /api/v1/rutas/importacion/plantilla` descarga `plantilla_importacion_rutas.csv`, UTF-8 con BOM para Excel; el mismo texto está en `backend/supabase/semillas/ejemplos/importacion_rutas_ejemplo.csv`):

```csv
ruta,orden,latitud,longitud,nombre_punto,empresa,codigo_publico
Ejemplo Fátima a Chipre (datos de ejemplo),1,5.052476,-75.497089,Fátima,Sideral,77
Ejemplo Fátima a Chipre (datos de ejemplo),2,5.0617019,-75.5079102,,Sideral,77
Ejemplo Fátima a Chipre (datos de ejemplo),3,5.0701278,-75.5179314,,Sideral,77
Ejemplo Fátima a Chipre (datos de ejemplo),4,5.07655,-75.525721,Chipre,Sideral,77
```

| Columna | Obligatoria | Regla |
|---|---|---|
| `ruta` | sí | Nombre de la ruta (2 a 120 caracteres). Las filas con el mismo nombre (sin distinguir tildes ni mayúsculas) son la misma ruta. |
| `orden` | sí | Entero desde 1, único dentro de la ruta. Se ordena por este valor; los saltos (1, 3, 5) se permiten. |
| `latitud`, `longitud` | sí | Número con punto o coma decimal; dentro de la caja de Manizales y Villamaría (`caja_ciudad`). |
| `nombre_punto` | no | Si falta se genera «Paradero <NombreRuta> N» (§23). Se ignora si el punto reutiliza un paradero existente. |
| `empresa` | sí | **Nombre** de una empresa activa (sin distinguir tildes ni mayúsculas). Una sola empresa por ruta: todas las filas de la ruta deben traer la misma. |
| `codigo_publico` | no | Solo dígitos (máx. 6). Igual en todas las filas de la ruta. |

Los encabezados se reconocen sin tildes ni mayúsculas, en cualquier orden, y con alias (`lat`, `lng`, `lon`, `nombre`, `codigo`). Las columnas desconocidas se ignoran y se devuelven en `columnasIgnoradas`.

**Formato del archivo:** solo **CSV** (ver decisiones). UTF-8 (con o sin BOM; si no es UTF-8 se intenta Windows-1252, lo que guarda Excel con «CSV (delimitado por comas)»). Separador coma, punto y coma o tabulador (se detecta por el encabezado). Filas vacías ignoradas. Se envía como **cuerpo crudo** de la petición con `Content-Type: text/csv` (no es multipart; así no hace falta una librería nueva): en el navegador, `fetch(url, { method: "POST", headers: { "Content-Type": "text/csv", Authorization }, body: archivo })`.

**Límites:** 200 KB, 400 filas de datos, **10 rutas por archivo**, **30 puntos por ruta**. Justificación: cada punto es una llamada a OSRM (demo compartido, secuencial, 0,2 s de pausa); al confirmar hay un presupuesto de **60 s en total** repartido entre las rutas (hasta 25 s cada una); lo que no alcance a pedirse queda en línea recta y se informa en `avisos` de esa ruta. Diez rutas de ~12 paradas son ~120 llamadas: caben en 60 s en un día normal y, si no, el trazado de las últimas sale en recta con aviso.

**Seguridad:** el archivo es dato no confiable: solo se lee como texto (no hay fórmulas ni macros), se cortan los archivos que pasan el máximo mientras se reciben, y **nunca se registra su contenido en los logs**. Los textos (`ruta`, `nombre_punto`, `empresa`) que empiecen con `=`, `+`, `-`, `@` o con un salto/tabulador se rechazan (`formula_no_permitida`) para evitar inyección de fórmulas si algún día se reexportan.

### `POST /api/v1/rutas/importacion/vista-previa`
Cuerpo: el CSV. **No escribe nada y no llama a OSRM** (solo valida y lee la BD). `200`:

```json
{ "totalFilas": 7, "seCrearian": 1,
  "resumen": { "validas": 1, "conErrores": 1, "duplicadas": 1 },
  "columnasIgnoradas": [], "erroresGenerales": [],
  "rutas": [
    { "nombre": "Ejemplo Fátima a Chipre (datos de ejemplo)", "estado": "valida", "puntos": 4, "empresa": "Sideral", "codigoPublico": "77",
      "paraderosNuevos": 4, "paraderosReutilizados": 0, "errores": [],
      "avisos": ["El trazado por calles se calcula al confirmar; si un tramo no tiene ruta real quedará en línea recta."] },
    { "nombre": "Fuera de zona", "estado": "con_errores", "puntos": 2, "empresa": "Sideral", "codigoPublico": null,
      "paraderosNuevos": null, "paraderosReutilizados": null, "avisos": [],
      "errores": [ { "fila": 5, "columna": "latitud", "motivo": "fuera_de_zona", "mensaje": "El punto está fuera de la zona de Manizales y Villamaría." } ] },
    { "nombre": "La Enea", "estado": "duplicada", "puntos": 2, "empresa": "Sideral", "codigoPublico": null, "paraderosNuevos": null,
      "paraderosReutilizados": null, "avisos": [],
      "errores": [ { "fila": null, "columna": "ruta", "motivo": "ruta_duplicada", "mensaje": "Ya existe una ruta con ese nombre; no se modifica." } ] } ] }
```
- `estado`: `valida` (se creará al confirmar), `con_errores` (no se creará) o `duplicada` (ya existe una ruta activa con ese nombre; **no se pisa**).
- `errores[]`: `fila` = línea del archivo (1 es el encabezado) o `null` si el error es de la ruta completa; `columna`; `motivo` (código estable) y `mensaje` en español. Motivos de fila: `numero_invalido`, `orden_invalido`, `orden_duplicado`, `codigo_invalido`, `formula_no_permitida`, `muy_largo`, `caracteres_invalidos`, `empresa_distinta`, `codigo_publico_distinta`, `obligatorio`. De ruta o de punto: `nombre_corto`, `pocos_puntos` (menos de 2), `demasiados_puntos` (más de 30), `falta_empresa`, `empresa_desconocida`, `ruta_duplicada`, `fuera_de_zona`, `coordenadas_invalidas`, `duplicado_consecutivo` (dos puntos seguidos a menos de 10 m), `ultimo_igual_al_primero`.
- `erroresGenerales[]`: filas que no se pueden asignar a una ruta (sin nombre de ruta).
- Los errores del archivo completo responden **`400 VALIDACION`** con `detalles: [{ "fila", "columna", "motivo" }]`: `archivo_vacio`, `sin_datos`, `archivo_muy_grande`, `formato_no_soportado` (es un .xlsx u otro binario), `codificacion`, `csv_invalido`, `columna_obligatoria` (una entrada por columna que falta, con `fila: 1`), `demasiadas_filas`, `demasiadas_rutas`.

### `POST /api/v1/rutas/importacion/confirmar`
Cuerpo: **el mismo CSV otra vez** (no hay token de vista previa: el servidor vuelve a leer y validar todo, así que no depende de lo que mostró la vista previa y no guarda estado). Crea, **de a una y en secuencia**, solo las rutas `valida`; las demás no se crean y se listan en `omitidas` con sus errores. Una ruta que falla al crearse (conflicto, error interno) pasa a `omitidas` y **las demás siguen**. Lo ya creado no se deshace.

`201` si se creó al menos una ruta; `200` si no se creó ninguna (por ejemplo, el mismo archivo por segunda vez: todas `duplicada`):
```json
{ "creadas": [ { "nombre": "Ejemplo Fátima a Chipre (datos de ejemplo)", "rutaId": "…", "puntos": 4,
                 "avisos": ["Tramo 3→4 sin ruta real, se usó línea recta."] } ],
  "omitidas": [ { "nombre": "Fuera de zona", "estado": "con_errores", "puntos": 2, "errores": [ … ], "avisos": [] } ],
  "erroresGenerales": [], "columnasIgnoradas": [], "totalFilas": 7,
  "resumen": { "creadas": 1, "omitidas": 1 } }
```
- `creadas[].avisos`: tramos que quedaron en línea recta (texto de §24); vacío si todo salió por calles.
- Los datos completos de cada ruta creada se leen con `GET /rutas/{rutaId}`.
- Idempotente respecto a los nombres: reenviar el archivo no crea duplicados ni modifica rutas existentes.
