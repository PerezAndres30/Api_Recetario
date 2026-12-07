import { cert, getApp, initializeApp, type App } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { DISPOSITIVOS_TABLE } from "./clients";
import { desasociarTokenFcm, listarTokensFcm } from "./dispositivos";

/** Canales de notificación que crea la app Android (AndroidNotificador). */
export type CanalAndroid = "likes" | "recomendaciones" | "nuevas_recetas";

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const NOMBRE_APP = "recetario-fcm";

const CODIGOS_TOKEN_INVALIDO = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
]);

function leerCuentaDeServicio(): ServiceAccount | null {
  const bruto = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!bruto) return null;
  try {
    // Acepta el JSON tal cual o codificado en base64 (más fácil de pasar por la línea de comandos).
    const texto = bruto.startsWith("{") ? bruto : Buffer.from(bruto, "base64").toString("utf8");
    const cuenta = JSON.parse(texto) as Partial<ServiceAccount>;
    if (!cuenta.project_id || !cuenta.client_email || !cuenta.private_key) return null;
    return cuenta as ServiceAccount;
  } catch {
    return null;
  }
}

/** true si la API tiene credenciales de Firebase y tabla de dispositivos (si no, las notificaciones se omiten). */
export function fcmConfigurado(): boolean {
  return leerCuentaDeServicio() !== null && Boolean(DISPOSITIVOS_TABLE);
}

/** App de Firebase Admin SDK, creada una sola vez por contenedor de Lambda. La cuenta de servicio vive solo en el servidor. */
function obtenerApp(): App | null {
  const cuenta = leerCuentaDeServicio();
  if (!cuenta) return null;
  try {
    return getApp(NOMBRE_APP);
  } catch {
    return initializeApp(
      {
        credential: cert({
          projectId: cuenta.project_id,
          clientEmail: cuenta.client_email,
          // Los saltos de línea de la clave pueden llegar escapados desde variables de entorno.
          privateKey: cuenta.private_key.replace(/\\n/g, "\n"),
        }),
      },
      NOMBRE_APP,
    );
  }
}

/**
 * Envía una notificación push (mensaje solo de datos) con Firebase Admin SDK a todos los dispositivos asociados al usuario.
 * Devuelve cuántos envíos tuvieron éxito. Sin credenciales configuradas devuelve 0 sin fallar.
 * Los tokens que FCM reporta como inválidos o caducados se desasocian automáticamente.
 */
export async function enviarNotificacionFcm(
  userId: string,
  titulo: string,
  cuerpo: string,
  data: Record<string, string> = {},
  canal: CanalAndroid = "likes",
): Promise<number> {
  const app = obtenerApp();
  if (!app || !DISPOSITIVOS_TABLE) return 0;

  const tokens = await listarTokensFcm(userId);
  if (tokens.length === 0) return 0;

  // Mensaje solo de datos (sin bloque "notification"): la app siempre lo recibe en onMessageReceived, también con
  // la app en segundo plano, y decide si mostrarlo según la sesión actual. "targetUserId" dice a quién va dirigido,
  // para que un teléfono que cambió de cuenta nunca muestre avisos privados de otra persona.
  const respuesta = await getMessaging(app).sendEachForMulticast({
    tokens,
    data: { ...data, titulo, cuerpo, canal, targetUserId: userId },
    android: { priority: "high" },
  });

  await Promise.all(
    respuesta.responses.map((r, i) =>
      !r.success && r.error && CODIGOS_TOKEN_INVALIDO.has(r.error.code)
        ? desasociarTokenFcm(userId, tokens[i] as string)
        : Promise.resolve(0),
    ),
  );
  return respuesta.successCount;
}
