import { getAutorId, getUserId, json, withErrors } from "../lib/http";
import { consultarSeguimiento } from "../lib/seguimiento";

// GET /cocineros/{autorId}/seguimiento  (usuario autenticado): { autorId, siguiendo, seguidores }
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  return json(200, await consultarSeguimiento(userId, getAutorId(event)));
});
