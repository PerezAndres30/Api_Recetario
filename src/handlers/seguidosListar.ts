import { getUserId, json, withErrors } from "../lib/http";
import { listarSeguidos } from "../lib/seguimiento";

// GET /seguidos  (usuario autenticado): { seguidos: [{ autorId, autorNombre, siguiendoDesde }] }
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);
  return json(200, { seguidos: await listarSeguidos(userId) });
});
