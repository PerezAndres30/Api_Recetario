import { DeleteCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, DISPOSITIVOS_TABLE, INDICE_FCM_TOKEN } from "./clients";

/** Registro de DispositivosTable (PK: userId, SK: fcmToken). */
export interface DispositivoFcmItem {
  userId: string;
  fcmToken: string;
  plataforma: "ANDROID" | "IOS" | "WEB";
  actualizadoEn: string;
}

/**
 * Asocia un token FCM al usuario (idempotente). Un token identifica un teléfono, así que pertenece a un solo
 * usuario: si otra cuenta lo tenía (se cerró sesión sin red y se inició con otra), se le quita antes de asignarlo.
 */
export async function registrarTokenFcm(
  userId: string,
  fcmToken: string,
  plataforma: "ANDROID" | "IOS" | "WEB" = "ANDROID",
): Promise<void> {
  const previos = await ddb.send(
    new QueryCommand({
      TableName: DISPOSITIVOS_TABLE,
      IndexName: INDICE_FCM_TOKEN,
      KeyConditionExpression: "fcmToken = :t",
      ExpressionAttributeValues: { ":t": fcmToken },
    }),
  );
  await Promise.all(
    ((previos.Items ?? []) as Array<{ userId?: string }>)
      .filter((i) => i.userId && i.userId !== userId)
      .map((i) => ddb.send(new DeleteCommand({ TableName: DISPOSITIVOS_TABLE, Key: { userId: i.userId, fcmToken } }))),
  );
  await ddb.send(
    new PutCommand({
      TableName: DISPOSITIVOS_TABLE,
      Item: {
        userId,
        fcmToken,
        plataforma,
        actualizadoEn: new Date().toISOString(),
      } satisfies DispositivoFcmItem,
    }),
  );
}

/** Tokens FCM vigentes de un usuario. */
export async function listarTokensFcm(userId: string): Promise<string[]> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: DISPOSITIVOS_TABLE,
      KeyConditionExpression: "userId = :uid",
      ExpressionAttributeValues: { ":uid": userId },
      ProjectionExpression: "fcmToken",
    }),
  );
  return ((r.Items ?? []) as Array<{ fcmToken: string }>).map((x) => x.fcmToken);
}

/**
 * Desasocia un token FCM específico o todos los del usuario (por ejemplo, al cerrar sesión).
 * Devuelve cuántos tokens se eliminaron.
 */
export async function desasociarTokenFcm(userId: string, fcmToken?: string): Promise<number> {
  if (fcmToken) {
    await ddb.send(
      new DeleteCommand({
        TableName: DISPOSITIVOS_TABLE,
        Key: { userId, fcmToken },
      }),
    );
    return 1;
  }

  const tokens = await listarTokensFcm(userId);
  await Promise.all(
    tokens.map((token) =>
      ddb.send(
        new DeleteCommand({
          TableName: DISPOSITIVOS_TABLE,
          Key: { userId, fcmToken: token },
        }),
      ),
    ),
  );
  return tokens.length;
}
