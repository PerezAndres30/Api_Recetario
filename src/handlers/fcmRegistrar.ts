import { getUserId, json, parseBody, withErrors } from "../lib/http";
import { registrarTokenFcm } from "../lib/fcm";
import { fcmTokenInput } from "../lib/schema";

// POST /notificaciones/token  (requiere Bearer JWT)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  const { token, plataforma } = parseBody(event, fcmTokenInput);

  await registrarTokenFcm(userId, token, plataforma);
  return json(200, { ok: true });
});
