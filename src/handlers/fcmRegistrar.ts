import { getUserId, json, parseBody, withErrors } from "../lib/http";
import { registrarTokenFcm } from "../lib/dispositivos";
import { fcmTokenInput } from "../lib/schema";

// POST /devices  (alias: /notificaciones/token)  (requiere Bearer JWT; cualquier rol)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  const { token, plataforma } = parseBody(event, fcmTokenInput);

  await registrarTokenFcm(userId, token, plataforma);
  return json(200, { ok: true });
});
