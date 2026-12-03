import { enviarNotificacionFcm } from "../lib/fcm";
import { getActorParaMutacion, getRecetaId, json, withErrors } from "../lib/http";
import { darLikeAtomico } from "../lib/likes";
import { buscarReceta } from "../lib/recetas";

// POST /recetas/{id}/like  (visitantes con X-Visitor-Id/X-Visitor-Token o registrados con Bearer JWT)
export const handler = withErrors(async (event) => {
  const actor = getActorParaMutacion(event);
  const recetaId = getRecetaId(event);

  const resultado = await darLikeAtomico(recetaId, actor.actorKey, actor.tipo);

  // Notificación push no bloqueante al autor de la receta si no es el mismo usuario.
  if (resultado.leDiLike) {
    try {
      const receta = await buscarReceta(recetaId);
      const esMismoAutor = actor.tipo === "USER" && receta?.userId === actor.userId;
      if (receta && !esMismoAutor) {
        await enviarNotificacionFcm(
          receta.userId,
          "¡Nuevo me gusta en tu receta!",
          `A alguien le gustó "${receta.titulo}"`,
          { recetaId: receta.recetaId, tipo: "LIKE" },
          "likes",
        );
      }
    } catch {
      // No interrumpir el flujo principal de likes si falla la notificación push.
    }
  }

  return json(200, resultado);
});
