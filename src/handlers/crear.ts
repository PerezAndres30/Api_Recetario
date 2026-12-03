import { randomUUID } from "node:crypto";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../lib/clients";
import { enviarNotificacionFcm, fcmConfigurado } from "../lib/fcm";
import { HttpError, json, parseBody, withErrors } from "../lib/http";
import { exigirCocinero } from "../lib/permisos";
import { buscarReceta } from "../lib/recetas";
import { listarSeguidoresIds } from "../lib/seguimiento";
import { buscarUsuarioPorId } from "../lib/usuarios";
import { aRespuesta, crearInput, type Receta } from "../lib/schema";

// POST /recetas  (exige token; la receta es pública desde que se guarda)
export const handler = withErrors(async (event) => {
  const userId = exigirCocinero(event);
  const { recetaId, ...datos } = parseBody(event, crearInput);

  // El id debe ser único en toda la tabla (la clave solo lo garantiza por usuario).
  if (recetaId && (await buscarReceta(recetaId))) {
    throw new HttpError(409, "Ya existe una receta con ese id");
  }

  // El nombre del autor se guarda con la receta para mostrarlo sin consultar usuarios en cada lectura.
  // Si no se puede resolver, la receta se crea igual (autorNombre = null).
  const autorNombre = await buscarUsuarioPorId(userId)
    .then((u) => u?.nombre ?? null)
    .catch((err) => {
      console.warn("No se pudo resolver el nombre del autor", err);
      return null;
    });

  const ahora = new Date().toISOString();
  const receta: Receta = {
    ...datos,
    userId,
    autorNombre,
    recetaId: recetaId ?? randomUUID(),
    likesCount: 0,
    tituloBusqueda: datos.titulo.toLowerCase(),
    creadaEn: ahora,
    actualizadaEn: ahora,
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: receta,
        ConditionExpression: "attribute_not_exists(recetaId)",
      }),
    );
  } catch (err) {
    if (err instanceof ConditionalCheckFailedException) {
      throw new HttpError(409, "Ya existe una receta con ese id");
    }
    throw err;
  }

  await avisarSeguidores(receta);

  return json(201, aRespuesta(receta, userId, { leDiLike: false, esFavorito: false }));
});

/**
 * Evento de negocio: un cocinero publica una receta -> push a quienes lo siguen.
 * Nunca interrumpe la creación: cualquier fallo de notificación se registra y se ignora.
 */
async function avisarSeguidores(receta: Receta): Promise<void> {
  if (!fcmConfigurado()) return;
  try {
    const seguidores = await listarSeguidoresIds(receta.userId);
    await Promise.allSettled(
      seguidores.map((seguidorId) =>
        enviarNotificacionFcm(
          seguidorId,
          `${receta.autorNombre ?? "Un cocinero que sigues"} publicó una receta`,
          receta.titulo,
          { recetaId: receta.recetaId, tipo: "NUEVA_RECETA" },
          "recomendaciones",
        ),
      ),
    );
  } catch (err) {
    console.warn("No se pudo avisar a los seguidores", err);
  }
}
