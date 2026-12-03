import { borrarToken } from "../lib/fcm";
import { HttpError, json, withErrors } from "../lib/http";
import { exigirCocinero } from "../lib/roles";

// DELETE /dispositivos/{token}  (solo cocinero): desasocia el token al cerrar sesión. Idempotente (204).
export const handler = withErrors(async (event) => {
  const userId = exigirCocinero(event);
  const crudo = event.pathParameters?.token;
  if (!crudo) throw new HttpError(400, "Falta el token del dispositivo");
  let token: string;
  try {
    token = decodeURIComponent(crudo);
  } catch {
    throw new HttpError(400, "El token del dispositivo no es válido");
  }
  await borrarToken(userId, token);
  return json(204);
});
