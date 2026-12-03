import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, INDICE_USUARIO_ID, USUARIOS_TABLE } from "./clients";
import type { UsuarioGuardado } from "./sesion";

/** Busca un usuario por su usuarioId (índice usuarioId-index de la tabla de usuarios). */
export async function buscarUsuarioPorId(usuarioId: string): Promise<UsuarioGuardado | undefined> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: USUARIOS_TABLE,
      IndexName: INDICE_USUARIO_ID,
      KeyConditionExpression: "usuarioId = :uid",
      ExpressionAttributeValues: { ":uid": usuarioId },
      Limit: 1,
    }),
  );
  return r.Items?.[0] as UsuarioGuardado | undefined;
}
