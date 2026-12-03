import { getAutorId, getUserId, json, withErrors } from "../lib/http";
import { dejarDeSeguirCocinero } from "../lib/seguimiento";

// DELETE /cocineros/{autorId}/seguir  (usuario autenticado; idempotente)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  return json(200, await dejarDeSeguirCocinero(userId, getAutorId(event)));
});
