import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, INDICE_USUARIO_ID, USUARIOS_TABLE } from "../lib/clients";
import { getUserId, HttpError, json, withErrors } from "../lib/http";
import { aPerfil, type UsuarioGuardado } from "../lib/sesion";

// GET /users/me  (requiere Bearer JWT)
export const handler = withErrors(async (event) => {
  const userId = getUserId(event);

  const r = await ddb.send(
    new QueryCommand({
      TableName: USUARIOS_TABLE,
      IndexName: INDICE_USUARIO_ID,
      KeyConditionExpression: "usuarioId = :uid",
      ExpressionAttributeValues: { ":uid": userId },
      Limit: 1,
    }),
  );

  const usuario = r.Items?.[0] as UsuarioGuardado | undefined;
  if (!usuario) {
    throw new HttpError(404, "Usuario no encontrado");
  }

  return json(200, aPerfil(usuario));
});
