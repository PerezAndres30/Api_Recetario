# Recetario API

API REST serverless para la app de recetas en Kotlin.

**Stack:** TypeScript (Node.js 22) · AWS SAM · API Gateway (HTTP API, HTTPS) · Lambda (arm64) · DynamoDB · Cloudinary (fotos) · Firebase Admin SDK (notificaciones push)

```
App Kotlin ──► API Gateway ──► Lambda (valida el token) ──► DynamoDB
     │                                         ├─ tabla usuarios  (correo, nombre, hash de contraseña)
     │                                         └─ tabla recetas   (por usuario + índice por recetaId)
     └──(foto, con firma de la API)──► Cloudinary
```

Las recetas son **públicas**: cualquiera puede explorarlas sin cuenta. Solo quien tiene cuenta crea recetas, y
solo el creador puede editarlas o eliminarlas.

## Requisitos

- Node.js 22+
- [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) configurado (`aws configure`) o las credenciales del Learner Lab (ver abajo)
- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)

## Desplegar desde cero

Elige la plantilla según tu cuenta de AWS:

| Cuenta | Plantilla |
|---|---|
| Cuenta normal de AWS | `template.yaml` (la que SAM usa por defecto) |
| AWS Academy Learner Lab | `template-learner-lab.yaml` (las Lambdas usan el rol `LabRole`, porque el lab no deja crear roles de IAM) |

### 1. Preparar credenciales

- **Cuenta normal:** `aws configure` y comprueba con `aws sts get-caller-identity`.
- **Learner Lab:** **Start Lab** → espera el círculo verde → **AWS Details** → **AWS CLI: Show**. Pega las 3 líneas
  (`aws_access_key_id`, `aws_secret_access_key`, `aws_session_token`) en `~/.aws/credentials`
  (Windows: `C:\Users\<usuario>\.aws\credentials`) bajo `[default]`, y en `~/.aws/config` pon `region = us-east-1`.
  Las credenciales caducan cuando termina la sesión del lab: hay que volver a copiarlas cada vez que lo inicies.

### 2. Generar la clave para firmar tokens (`JwtSecret`)

La API firma con esta clave los tokens de sesión. Debe tener mínimo 32 caracteres y no debe compartirse ni subirse a Git.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Copia el resultado y guárdalo: lo necesitarás en el paso 3 y en cada redespliegue.

### 2b. Cuenta de Cloudinary

Las fotos se alojan en Cloudinary (el plan gratuito basta: 10 MB por imagen). En el panel de tu cuenta hay tres datos:
**cloud name**, **API key** y **API secret**. Solo el secreto es confidencial: nunca va en la app, en Git ni en un chat.
Se pasan como parámetros de SAM (`CloudinaryCloudName`, `CloudinaryApiKey`, `CloudinaryApiSecret`) y llegan a las Lambdas
como variables de entorno. Si el secreto se expone, se regenera en Cloudinary y se vuelve a desplegar.

### 3. Compilar y desplegar

```bash
npm install
npm run typecheck        # opcional: revisa tipos
```

Cuenta normal:

```bash
sam build
sam deploy --guided
```

Learner Lab:

```bash
sam build -t template-learner-lab.yaml
sam deploy --guided
```

Respuestas para `sam deploy --guided`:

| Pregunta | Respuesta |
|---|---|
| Stack Name | `recetario-api` (o el que quieras) |
| AWS Region | tu región (en el Learner Lab: `us-east-1`) |
| Parameter Stage | Enter (`dev`) |
| Parameter CloudinaryCloudName | el *cloud name* de tu cuenta |
| Parameter CloudinaryApiKey | la *API key* de tu cuenta |
| Parameter CloudinaryApiSecret | el *API secret* (no se muestra al escribir) |
| Parameter JwtSecret | pega la clave del paso 2 (no se muestra al escribir) |
| Confirm changes before deploy | `N` (o `y` si quieres revisar el cambio) |
| Allow SAM CLI IAM role creation | Enter (`Y`) |
| Disable rollback | Enter (`N`) |
| `<Función> has no authentication. Is this okay?` | **`y`** (aparece una vez por función). Es correcto: la API valida el token dentro de cada Lambda, y `/register` y `/login` deben ser públicas |
| Save arguments to configuration file | Enter (`Y`) |

Tarda unos minutos. Se crean la API, las 8 Lambdas y las tablas de **usuarios** y **recetas** (DynamoDB, la de recetas con un índice por `recetaId`).

### 4. Obtener la URL

Al terminar, SAM imprime los **Outputs**: `ApiUrl` y `Region`. Para volver a verlos:

```bash
aws cloudformation describe-stacks --stack-name recetario-api --query "Stacks[0].Outputs"
```

Pega la `ApiUrl` (termina en `/`) en la app Android, en `app/build.gradle.kts`, dentro de `API_BASE_URL`.

### 5. Probar que funciona

```bash
API=<ApiUrl sin la barra final>
curl -X POST "$API/register" -H "Content-Type: application/json" \
  -d '{"nombre":"Ana","correo":"ana@correo.com","password":"Passw0rd123"}'
```

Debe responder `201` con un `token` y los datos del usuario. Si responde `500`, revisa los logs con
`sam logs --stack-name recetario-api --tail`.

### Redesplegar después de cambios

Los secretos no se guardan en `samconfig.toml`, así que se pasan cada vez:

```bash
sam build                # o: sam build -t template-learner-lab.yaml
sam deploy --parameter-overrides JwtSecret="<tu clave>" CloudinaryCloudName="<cuenta>" \
  CloudinaryApiKey="<api key>" CloudinaryApiSecret="<api secret>"
```

Usa siempre la misma clave: si cambia, los tokens ya emitidos dejan de ser válidos y los usuarios tendrán que iniciar sesión otra vez.

### Si ya tenías una versión anterior desplegada (con Cognito)

Esta versión no es compatible con ella. Elimínala primero (`sam delete --stack-name <stack-anterior>`) o usa otro
nombre de stack. Los usuarios y recetas anteriores no se conservan.

## Endpoints

`/register`, `/login` y la lectura de recetas (`GET /recetas`, `GET /recetas/{id}`) son **públicos**. El resto exige el
header `Authorization: Bearer <token>` con el `token` que devuelven `/register` y `/login`. En las rutas públicas el token
es opcional: si viene y es válido, la respuesta indica con `esPropia` si la receta es del usuario; si falta o venció, se
trata como visitante.

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| POST | `/register` | Público | Guarda el usuario en la base de datos y devuelve la sesión. Body: `{ nombre, correo, password }` |
| POST | `/login` | Público | Inicia sesión. Body: `{ correo, password }` |
| GET | `/recetas` | Público | Catálogo con las recetas de todos. Filtros opcionales: `?categoria=postre&q=pastel` |
| GET | `/recetas?mias=true` | Token | Solo las recetas del usuario. Admite además `&favorita=true` |
| GET | `/recetas/{id}` | Público | Detalle de una receta |
| POST | `/recetas` | Token | Crea una receta (puedes mandar tu propio `recetaId` UUID; debe ser único en toda la tabla). Es pública desde que se guarda |
| PUT | `/recetas/{id}` | Creador | Edita una receta (reemplaza los campos editables) |
| DELETE | `/recetas/{id}` | Creador | Elimina la receta y su foto |
| POST | `/recetas/{id}/imagen-firma` | Creador | Devuelve la firma para subir la foto de esa receta a Cloudinary |

### Respuesta de `/register` y `/login`

```json
{ "token": "<JWT firmado por la API>", "usuario": { "id": "…", "nombre": "Ana", "correo": "ana@correo.com" } }
```

La contraseña debe tener mínimo 8 caracteres. Se guarda cifrada (scrypt con sal), nunca en texto plano.
Errores: `400` datos inválidos · `401` credenciales incorrectas · `409` el correo ya existe.
El token dura 24 horas; pasado ese tiempo la API responde `401` y la app debe volver a iniciar sesión.

### Cuerpo de POST / PUT `/recetas`

```json
{
  "titulo": "Pastel de chocolate",
  "descripcion": "Húmedo y fácil",
  "categoria": "postre",
  "tiempoMinutos": 60,
  "porciones": 8,
  "ingredientes": [
    { "nombre": "Harina", "cantidad": "2", "unidad": "tazas" },
    { "nombre": "Cacao", "cantidad": "1/2", "unidad": "taza" }
  ],
  "pasos": ["Precalienta el horno a 180 °C", "Mezcla los ingredientes secos"],
  "favorita": false
}
```

### Respuesta de una receta

Además de los campos del cuerpo, trae `recetaId`, `creadaEn`, `actualizadaEn` y:

- `esPropia`: `true` si la receta es del usuario que hace la petición (siempre `false` para visitantes). La API no expone el id del autor.
- `imagenUrl` e `imagenPublicId`: la foto en Cloudinary, o `null` si no tiene.

### Fotos (Cloudinary)

La app sube la foto directo a Cloudinary; la API solo firma la subida y guarda la URL. El secreto de Cloudinary nunca sale de la API.

1. La receta debe existir. Si es nueva, se guarda primero sin foto (`POST /recetas`).
2. `POST /recetas/{id}/imagen-firma` (con token del creador) devuelve:
   `{ uploadUrl, cloudName, apiKey, timestamp, signature, publicId, allowedFormats, overwrite, invalidate }`.
3. La app hace `POST multipart/form-data` a `uploadUrl` con los campos `file`, `api_key`, `timestamp`, `signature`, `public_id`,
   `allowed_formats`, `overwrite` e `invalidate`, con los **mismos valores** recibidos (la firma cubre todos menos `file` y `api_key`).
   Esta petición va **sin** el header `Authorization`. La firma dura una hora.
4. Cloudinary responde con `secure_url` y `public_id`. La app los manda en `PUT /recetas/{id}` como `imagenUrl` e `imagenPublicId`.
5. La API valida que sean de esa receta y de nuestra cuenta, y los guarda.

En `PUT`: si no se envían `imagenUrl` e `imagenPublicId`, la foto actual se conserva; con ambos en `null` se quita (y se borra en
Cloudinary); deben enviarse siempre juntos. El identificador de la foto es fijo por receta
(`recetario/recetas/{recetaId}`), así que subir otra la reemplaza. Formatos permitidos: jpg, png y webp.
Recomendación para la app: subir JPEG de máximo 1600 px por el lado largo (el plan gratuito acepta hasta 10 MB y 25 megapíxeles).

### Errores

Siempre JSON: `{ "error": "mensaje" }`. En validaciones (`400`) también viene `detalles` con el campo y el motivo.
Códigos usados: `400` datos inválidos · `401` sin token o token inválido · `403` la receta es de otro usuario ·
`404` no existe · `409` id duplicado · `500` error interno.

## Probar con curl

```bash
API=<ApiUrl sin la barra final>

# 1) Registrar (devuelve el token)
curl -X POST "$API/register" -H "Content-Type: application/json" \
  -d '{"nombre":"Ana","correo":"ana@correo.com","password":"Passw0rd123"}'

# 2) Iniciar sesión y guardar el token
TOKEN=$(curl -s -X POST "$API/login" -H "Content-Type: application/json" \
  -d '{"correo":"ana@correo.com","password":"Passw0rd123"}' | node -pe "JSON.parse(require('fs').readFileSync(0)).token")

# 3) Crear una receta
curl -X POST "$API/recetas" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{
  "titulo": "Huevos revueltos",
  "categoria": "desayuno",
  "tiempoMinutos": 10,
  "porciones": 2,
  "ingredientes": [{ "nombre": "Huevo", "cantidad": "4", "unidad": "pzas" }],
  "pasos": ["Bate los huevos", "Cocínalos a fuego bajo"]
}'

# 4) Listar
curl "$API/recetas" -H "Authorization: Bearer $TOKEN"
```

## Conectar la app Kotlin

- **Login y registro:** la app solo usa Retrofit contra `POST /login` y `POST /register`; no necesita ningún SDK de AWS.
- **Retrofit:** `baseUrl` = `ApiUrl` (termina en `/`). Un interceptor de OkHttp agrega `Authorization: Bearer <token>` a cada petición
  cuando hay sesión; las consultas de visitantes van sin token.
- **Fotos:** la subida a Cloudinary usa un cliente OkHttp aparte, **sin** ese interceptor.

## Seguridad (ya incluida)

- Cualquiera puede leer las recetas, pero solo el creador las modifica, elimina o firma su foto: `userId` sale del token firmado,
  nunca del cuerpo de la petición, y se compara con el autor guardado (403 si no coincide).
- La API de Cloudinary firma cada subida con un identificador fijo por receta: nadie puede sobrescribir la foto de otra.
- Contraseñas con hash scrypt y sal aleatoria; el correo es único (condición en DynamoDB).
- El mismo mensaje de error si falla el correo o la contraseña, para no revelar qué cuentas existen.
- Tokens firmados con HMAC-SHA256 y expiración de 24 horas.

## Mejoras para más adelante

- Restringir `AllowOrigins` de CORS si agregas una versión web.
- Cerrar sesión en el servidor (lista de tokens revocados) y renovar tokens con un refresh token.
- Paginación en `GET /recetas`: el catálogo hace un `Scan` de toda la tabla, suficiente para pocas recetas. Con muchas, conviene un
  índice por fecha y paginar.

## Pruebas

```bash
npm install
npm run typecheck
npm test        # vitest: lectura pública, autenticación, propiedad (401/403/404), fotos y firma de Cloudinary
```

Las pruebas usan una tabla simulada en memoria; no tocan AWS ni Cloudinary.

## Eliminar todo

```bash
sam delete --stack-name recetario-api
```

Borra la API, las Lambdas y las dos tablas (incluidos los datos).

## Autorización por rol (servidor)

El token JWT lleva el rol (`COCINERO` o `EXPLORADOR`). `POST /recetas`, `PUT/DELETE /recetas/{id}` y
`POST /recetas/{id}/imagen-firma` exigen `COCINERO`: sin token o token inválido → **401**; `EXPLORADOR` → **403**.
Los tokens emitidos antes de los roles se tratan como `COCINERO`. El visitante anónimo (`X-Visitor-Token`) sigue
limitado a lectura, likes y contacto.

## Contrato vigente (referencia para la app)

Roles del usuario registrado: `COCINERO` (crea/edita/borra sus recetas) y `EXPLORADOR` (solo lectura, likes, favoritos, contacto y seguimiento). El visitante anónimo usa `X-Visitor-Token` (`POST /visitante/sesion`) y solo lee y da likes. Errores: `401` sin token o token inválido · `403` rol sin permiso · `404` no existe · `409` conflicto.

| Método | Ruta | Acceso | Notas |
| ------ | ---- | ------ | ----- |
| GET | `/users/me` | Token | `{ id, nombre, correo, rol }` |
| POST | `/contact` | Público | Body `{ nombre, correo, asunto, mensaje }` → `201 { ok, id, mensaje }` |
| POST | `/visitante/sesion` | Público | `{ visitorId, visitorToken }` |
| POST / DELETE | `/recetas/{id}/like` | Token o visitante | Likes |
| GET | `/favoritos` | Token | Recetas guardadas |
| POST / DELETE | `/favoritos/{id}` | Token | Guardar / quitar |
| POST / DELETE | `/cocineros/{autorId}/seguir` | Token | Seguir / dejar de seguir (idempotentes). No se puede seguir a uno mismo (`400`); el cocinero debe existir y ser `COCINERO` (`404`) |
| GET | `/cocineros/{autorId}/seguimiento` | Token | `{ autorId, siguiendo, seguidores }` |
| GET | `/seguidos` | Token | `{ seguidos: [{ autorId, autorNombre, siguiendoDesde }] }` |

## Autor y seguimiento en las recetas

Toda receta devuelta (`GET /recetas`, `GET /recetas/{id}`, `GET /favoritos`, `POST`, `PUT`) incluye:

- `autorId`: id del cocinero que la creó.
- `autorNombre`: su nombre (`null` en recetas históricas hasta ejecutar el script de abajo).
- `siguiendoAutor`: `true` si el usuario autenticado sigue a ese autor (siempre `false` para visitantes).

Si ya existen recetas anteriores a esta versión, completa su `autorNombre` (el `autorId` no necesita migración):

```bash
TABLE_NAME=<tabla-recetas> USUARIOS_TABLE=<tabla-usuarios> npx tsx scripts/completar-autor.ts            # solo lectura
TABLE_NAME=<tabla-recetas> USUARIOS_TABLE=<tabla-usuarios> npx tsx scripts/completar-autor.ts --apply    # escribe
```

Los nombres reales de las tablas salen de `aws cloudformation describe-stack-resources --stack-name recetario-api`.

## Si la app recibe 404 o 500 después de actualizar

Casi siempre es que el stack desplegado no corresponde al código. Esta versión agrega la tabla `SeguidosTable`, la variable `SEGUIDOS_TABLE` y cuatro Lambdas, así que hay que redesplegar:

```bash
sam build                                  # Learner Lab: sam build -t template-learner-lab.yaml
sam deploy --parameter-overrides JwtSecret="<clave>" CloudinaryCloudName="<cuenta>" \
  CloudinaryApiKey="<api key>" CloudinaryApiSecret="<api secret>"
sam logs --stack-name recetario-api --tail        # ver el error real de cualquier 500
```

Usa la misma plantilla en cada despliegue (`template.yaml` o `template-learner-lab.yaml`) y la misma `JwtSecret`. Un `404` en una ruta de este README significa que el stack aún no la tiene; un `500` suele ser una variable de entorno o tabla ausente (revisa los logs).

## Documentación de la API (Swagger / OpenAPI y Postman)

- [`docs/openapi.yaml`](docs/openapi.yaml): especificación **OpenAPI 3.0** con todos los endpoints, esquemas, roles y errores.
  Se puede abrir en [Swagger Editor](https://editor.swagger.io) (File → Import file) o con cualquier visor OpenAPI.
- [`docs/Recetario-API.postman_collection.json`](docs/Recetario-API.postman_collection.json): colección de **Postman** lista para importar.
  Usa las variables `baseUrl`, `token`, `visitorToken`, `recetaId`, `autorId` y `fcmToken`. Al ejecutar *Iniciar sesión*
  o *Registrar usuario* guarda el `token`; al ejecutar *Crear receta* guarda el `recetaId`. Cada request verifica el código HTTP esperado.
- `npm test` valida la especificación y comprueba que **documenta exactamente las rutas desplegadas** en `template.yaml`
  (y que `template-learner-lab.yaml` expone las mismas), para que la documentación no se desfase del código.

## Dispositivos y notificaciones push (FCM)

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| POST | `/devices` | Token (cualquier rol) | Registra el token FCM del dispositivo al iniciar sesión. Body: `{ token, plataforma? }` (`ANDROID` por defecto) |
| DELETE | `/devices` | Token (cualquier rol) | Desasocia el dispositivo al cerrar sesión: `?token=<fcm>` (o `{ "token": "…" }` en el cuerpo) elimina solo ese; sin token elimina todos los del usuario |

`/notificaciones/token` sigue funcionando como alias de `/devices` (obsoleto) para no romper versiones anteriores de la app.

**Eventos de negocio que disparan una notificación** (se envían con **Firebase Admin SDK** desde las Lambdas; la app nunca recibe credenciales):

| Evento | Destinatario | `data` de la notificación | Canal Android |
|---|---|---|---|
| Alguien da like a una receta | Autor de la receta (si no es el mismo usuario) | `{ tipo: "LIKE", recetaId, titulo, cuerpo, canal, targetUserId }` | `likes` |
| Un cocinero publica una receta (`POST /recetas`) | Cada seguidor del cocinero | `{ tipo: "NUEVA_RECETA", recetaId, titulo, cuerpo, canal, targetUserId }` | `nuevas_recetas` |

**Los mensajes son solo de datos** (sin bloque `notification`): la app los recibe siempre en `onMessageReceived`, incluso en segundo
plano, y construye la notificación con `titulo`, `cuerpo` y `canal`. `targetUserId` indica a qué usuario va dirigido; si no coincide con la
sesión actual del teléfono, la app debe descartarlo. **Un token FCM pertenece a un solo usuario**: `POST /devices` se lo quita a la cuenta
anterior (requiere el índice `fcmToken-index`, incluido en las plantillas).

La app debe usar `tipo` y `recetaId` para abrir la pantalla correspondiente al tocar la notificación. Los tokens que FCM reporta como
caducados o inválidos se desasocian automáticamente. Un fallo de FCM **nunca** interrumpe la acción principal (el like o la receta se guardan igual).

### Configurar Firebase en el servidor

1. En la consola de Firebase: *Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada* (descarga un JSON).
2. Conviértelo a base64 (una sola línea, sin comillas que escapar; también se acepta el JSON tal cual):

```bash
node -e "console.log(Buffer.from(JSON.stringify(require('./cuenta-de-servicio.json'))).toString('base64'))"
```

3. Pásalo como parámetro `FcmServiceAccountJson` al desplegar (no se guarda en Git ni en `samconfig.toml`):

```bash
sam deploy --parameter-overrides JwtSecret="<clave>" CloudinaryCloudName="<cuenta>" CloudinaryApiKey="<api key>" \
  CloudinaryApiSecret="<api secret>" FcmServiceAccountJson="<base64 del paso 2>"
```

4. Sin ese parámetro la API funciona igual y simplemente no envía notificaciones.

> El JSON de la cuenta de servicio nunca debe estar en el repositorio de la app Android ni en este repositorio.
> Las variables de entorno de una Lambda admiten 4 KB en total: el JSON de Firebase (~2.4 KB) cabe, pero deja poco margen para variables nuevas.

## Cobertura de la rúbrica (API REST, FCM y backend)

| Requisito | Dónde está |
|---|---|
| API propia desplegada con HTTPS y base de datos en el servidor | API Gateway HTTP API (HTTPS) + DynamoDB; `template.yaml` / `template-learner-lab.yaml` |
| JWT y autorización por rol en cada endpoint protegido (401/403) | `src/lib/jwt.ts`, `src/lib/permisos.ts`; `COCINERO` gestiona recetas, `EXPLORADOR` solo lectura |
| JSON consistente y códigos HTTP correctos | `withErrors` en `src/lib/http.ts`: `{ error }` y `detalles` en 400; 201/204 donde corresponde |
| Endpoints mínimos: auth, users/me, contact, devices, CRUD | `/register`, `/login`, `/users/me`, `/contact`, `/devices`, `/recetas…` |
| Documentación Swagger/OpenAPI o Postman | `docs/openapi.yaml` y `docs/Recetario-API.postman_collection.json` |
| Dispositivo se registra al iniciar sesión y se desasocia al cerrarla | `POST` / `DELETE /devices` |
| Notificación enviada con Firebase Admin SDK ante un evento de negocio real | `src/lib/fcm.ts`; likes y publicación de recetas a seguidores |
| Cuenta de servicio fuera de la app | Solo parámetro `NoEcho` de SAM → variable de entorno de la Lambda |
