import { getActorParaMutacion, getRecetaId, json, withErrors } from "../lib/http";
import { notificarLike } from "../lib/fcm";
import { darLikeDetallado } from "../lib/likes";

// POST /recetas/{id}/like  (visitantes con X-Visitor-Token o registrados con Bearer JWT)
// Si el like es nuevo y no es del propio autor, le llega una notificación push (FCM) al dueño de la receta.
export const handler = withErrors(async (event) => {
  const actor = getActorParaMutacion(event);
  const recetaId = getRecetaId(event);

  const { estado, creado, receta } = await darLikeDetallado(recetaId, actor.actorKey, actor.tipo);
  if (creado && !(actor.tipo === "USER" && actor.userId === receta.userId)) {
    await notificarLike(receta);
  }
  return json(200, estado);
});
