import { getUserId, getVisitorTokenVerificado, HttpError, type Event } from "./http";
import { leerClaims, type Rol } from "./jwt";

/**
 * Roles de la app (el servidor es la autoridad; la app solo oculta/muestra UI):
 *  - "cocinero": usuario registrado (Bearer JWT). Puede crear, editar y borrar sus recetas y recibir notificaciones push.
 *  - "visitante": sesión anónima (X-Visitor-Token firmado). Solo lectura, likes y contacto.
 */
export interface Identidad {
  rol: Rol;
  /** userId para "cocinero"; visitorId para "visitante". */
  id: string;
  correo: string | null;
}

/** Devuelve la identidad si hay credenciales válidas; null si no hay ninguna. 401 si el Bearer es inválido. */
export function identidadOpcional(event: Event): Identidad | null {
  const auth = event.headers?.authorization ?? event.headers?.Authorization;
  if (auth && auth.trim()) {
    const userId = getUserId(event); // lanza 401 si el token es inválido o expiró
    const token = auth.trim().split(/\s+/)[1] ?? "";
    return { rol: "cocinero", id: userId, correo: leerClaims(token)?.correo ?? null };
  }
  const visitorId = getVisitorTokenVerificado(event);
  return visitorId ? { rol: "visitante", id: visitorId, correo: null } : null;
}

/** 401 si no hay credenciales válidas. */
export function exigirIdentidad(event: Event): Identidad {
  const identidad = identidadOpcional(event);
  if (!identidad) throw new HttpError(401, "No autorizado");
  return identidad;
}

/** 401 sin credenciales, 403 si es visitante; devuelve el userId del cocinero. */
export function exigirCocinero(event: Event): string {
  const identidad = exigirIdentidad(event);
  if (identidad.rol !== "cocinero") {
    throw new HttpError(403, "Solo un cocinero (usuario registrado) puede hacer esto");
  }
  return identidad.id;
}
