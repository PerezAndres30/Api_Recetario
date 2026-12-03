import { createSign } from "node:crypto";
import { DeleteCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, DISPOSITIVOS_TABLE } from "./clients";

export interface DispositivoFcmItem {
  userId: string;
  fcmToken: string;
  plataforma: "ANDROID" | "IOS" | "WEB";
  actualizadoEn: string;
}

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export async function registrarTokenFcm(
  userId: string,
  fcmToken: string,
  plataforma: "ANDROID" | "IOS" | "WEB" = "ANDROID",
): Promise<void> {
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

/**
 * Desasocia un token FCM específico o todos los tokens del usuario (por ejemplo, al cerrar sesión).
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

  const r = await ddb.send(
    new QueryCommand({
      TableName: DISPOSITIVOS_TABLE,
      KeyConditionExpression: "userId = :uid",
      ExpressionAttributeValues: { ":uid": userId },
      ProjectionExpression: "fcmToken",
    }),
  );

  const items = (r.Items ?? []) as Array<{ fcmToken: string }>;
  await Promise.all(
    items.map((item) =>
      ddb.send(
        new DeleteCommand({
          TableName: DISPOSITIVOS_TABLE,
          Key: { userId, fcmToken: item.fcmToken },
        }),
      ),
    ),
  );
  return items.length;
}

/**
 * Envía una notificación push vía FCM HTTP v1 a todos los dispositivos del usuario.
 * Si FCM_SERVICE_ACCOUNT_JSON no está configurado, retorna silenciosamente sin fallar.
 */
export async function enviarNotificacionFcm(
  userId: string,
  titulo: string,
  cuerpo: string,
  data?: Record<string, string>,
): Promise<number> {
  const rawAccount = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawAccount || !DISPOSITIVOS_TABLE) return 0;

  let account: ServiceAccount;
  try {
    account = JSON.parse(rawAccount) as ServiceAccount;
  } catch {
    return 0;
  }
  if (!account.project_id || !account.client_email || !account.private_key) return 0;

  const r = await ddb.send(
    new QueryCommand({
      TableName: DISPOSITIVOS_TABLE,
      KeyConditionExpression: "userId = :uid",
      ExpressionAttributeValues: { ":uid": userId },
      ProjectionExpression: "fcmToken",
    }),
  );

  const tokens = ((r.Items ?? []) as Array<{ fcmToken: string }>).map((x) => x.fcmToken);
  if (tokens.length === 0) return 0;

  const accessToken = await obtenerAccessTokenGoogle(account);
  if (!accessToken) return 0;

  let enviados = 0;
  for (const token of tokens) {
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: titulo, body: cuerpo },
            data: data ?? {},
          },
        }),
      },
    );
    if (res.ok) {
      enviados++;
    } else if (res.status === 404 || res.status === 410) {
      await desasociarTokenFcm(userId, token);
    }
  }
  return enviados;
}

async function obtenerAccessTokenGoogle(account: ServiceAccount): Promise<string | null> {
  const ahora = Math.floor(Date.now() / 1000);
  const b64 = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const header = b64({ alg: "RS256", typ: "JWT" });
  const claim = b64({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: ahora,
    exp: ahora + 3600,
  });
  const unsigned = `${header}.${claim}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  const signature = signer.sign(account.private_key, "base64url");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature}`,
    }),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { access_token?: string };
  return body.access_token ?? null;
}
