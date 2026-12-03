import { createSign } from "node:crypto";
import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, DISPOSITIVOS_TABLE } from "./clients";
import { queryPaginado } from "./dynamo";
import type { Receta } from "./schema";

/**
 * Envío de notificaciones push con Firebase Cloud Messaging (HTTP v1) usando una cuenta de servicio.
 * Sin dependencias: JWT RS256 con node:crypto + fetch. Si Firebase no está configurado, todo es un no-op
 * (la API sigue funcionando; solo no salen pushes).
 */
interface ConfigFcm {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function configFcm(): ConfigFcm | null {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n").trim();
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

const b64 = (d: string | Buffer) => Buffer.from(d).toString("base64url");
let cacheToken: { valor: string; expira: number } | null = null;

async function tokenDeAcceso(cfg: ConfigFcm): Promise<string> {
  const ahora = Math.floor(Date.now() / 1000);
  if (cacheToken && cacheToken.expira - 60 > ahora) return cacheToken.valor;

  const cuerpo = b64(
    JSON.stringify({
      iss: cfg.clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: ahora,
      exp: ahora + 3600,
    }),
  );
  const cabecera = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const firma = createSign("RSA-SHA256").update(`${cabecera}.${cuerpo}`).sign(cfg.privateKey, "base64url");

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecera}.${cuerpo}.${firma}`,
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`OAuth de Firebase falló (${res.status})`);
  const { access_token, expires_in } = (await res.json()) as { access_token: string; expires_in: number };
  cacheToken = { valor: access_token, expira: ahora + expires_in };
  return access_token;
}

export interface Push {
  titulo: string;
  cuerpo: string;
  datos?: Record<string, string>;
}

/** Envía a un token. Devuelve "invalido" si FCM dice que el token ya no sirve (se debe borrar). */
async function enviarAToken(cfg: ConfigFcm, token: string, push: Push): Promise<"ok" | "invalido" | "error"> {
  const acceso = await tokenDeAcceso(cfg);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${cfg.projectId}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${acceso}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: push.titulo, body: push.cuerpo },
        data: push.datos ?? {},
        android: { priority: "HIGH" },
      },
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (res.ok) return "ok";
  if (res.status === 404 || res.status === 400) {
    const texto = await res.text().catch(() => "");
    if (/UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(texto)) return "invalido";
  }
  return "error";
}

export async function tokensDeUsuario(userId: string): Promise<string[]> {
  const items = await queryPaginado<{ token: string }>({
    TableName: DISPOSITIVOS_TABLE,
    KeyConditionExpression: "userId = :u",
    ExpressionAttributeValues: { ":u": userId },
  });
  return items.map((i) => i.token);
}

/** Mejor esfuerzo: nunca lanza (un fallo de FCM no debe romper la acción del usuario). */
export async function enviarPushAUsuario(userId: string, push: Push): Promise<number> {
  const cfg = configFcm();
  if (!cfg) return 0;
  try {
    const tokens = await tokensDeUsuario(userId);
    let enviados = 0;
    for (const token of tokens) {
      const r = await enviarAToken(cfg, token, push);
      if (r === "ok") enviados += 1;
      if (r === "invalido") {
        await ddb.send(new DeleteCommand({ TableName: DISPOSITIVOS_TABLE, Key: { userId, token } }));
      }
    }
    return enviados;
  } catch (err) {
    console.error("FCM: no se pudo enviar la notificación", err);
    return 0;
  }
}

export function notificarLike(receta: Receta): Promise<number> {
  return enviarPushAUsuario(receta.userId, {
    titulo: "¡Le gustó tu receta!",
    cuerpo: `A alguien le gustó «${receta.titulo}»`,
    datos: { tipo: "like", recetaId: receta.recetaId },
  });
}

export async function guardarToken(userId: string, token: string, plataforma: string): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: DISPOSITIVOS_TABLE,
      Item: { userId, token, plataforma, registradoEn: new Date().toISOString() },
    }),
  );
}

export async function borrarToken(userId: string, token: string): Promise<void> {
  await ddb.send(new DeleteCommand({ TableName: DISPOSITIVOS_TABLE, Key: { userId, token } }));
}
