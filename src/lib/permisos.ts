import { getUserId, HttpError, type Event } from "./http";
import { leerRolToken } from "./jwt";

/**
 * Autorización por rol en el servidor (la app solo oculta botones):
 *  - sin token o token inválido/expirado -> 401
 *  - rol EXPLORADOR (solo lectura)       -> 403
 *  - rol COCINERO                        -> devuelve el userId
 */
export function exigirCocinero(event: Event): string {
  const userId = getUserId(event); // 401
  const auth = (event.headers?.authorization ?? event.headers?.Authorization ?? "").trim();
  const rol = leerRolToken(auth.split(/\s+/)[1] ?? "");
  if (rol !== "COCINERO") throw new HttpError(403, "Tu rol es de solo lectura: solo un cocinero puede gestionar recetas");
  return userId;
}
