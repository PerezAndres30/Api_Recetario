import { getAutorId, getUserId, json, withErrors } from "../lib/http";
import { seguirCocinero } from "../lib/seguimiento";

// POST /cocineros/{autorId}/seguir  (usuario autenticado; idempotente)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  return json(200, await seguirCocinero(userId, getAutorId(event)));
});
