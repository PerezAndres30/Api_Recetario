import { guardarToken } from "../lib/fcm";
import { json, parseBody, withErrors } from "../lib/http";
import { exigirCocinero } from "../lib/roles";
import { dispositivoInput } from "../lib/schema";

// POST /dispositivos  (solo cocinero): registra el token FCM del teléfono para recibir notificaciones push.
// Es idempotente: registrar el mismo token otra vez no duplica nada.
export const handler = withErrors(async (event) => {
  const userId = exigirCocinero(event);
  const { token, plataforma } = parseBody(event, dispositivoInput);
  await guardarToken(userId, token, plataforma);
  return json(200, { registrado: true });
});
