import { desasociarTokenFcm } from "../lib/dispositivos";
import { getUserId, json, parseBody, withErrors } from "../lib/http";
import { fcmEliminarInput } from "../lib/schema";

// DELETE /devices  (alias: /notificaciones/token)  (requiere Bearer JWT; si no viene token en body/query desasocia todos)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  const queryToken = event.queryStringParameters?.token?.trim();
  const bodyToken = event.body ? parseBody(event, fcmEliminarInput).token : undefined;
  const token = bodyToken ?? (queryToken && queryToken.length >= 10 ? queryToken : undefined);

  const eliminados = await desasociarTokenFcm(userId, token);
  return json(200, { ok: true, eliminados });
});
