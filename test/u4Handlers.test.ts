import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "../src/lib/http";

process.env.JWT_SECRET = "una-clave-de-prueba-de-al-menos-32-caracteres";

function eventDe(opts: {
  headers?: Record<string, string>;
  body?: unknown;
  queryStringParameters?: Record<string, string>;
}): Event {
  return {
    headers: opts.headers ?? {},
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    queryStringParameters: opts.queryStringParameters,
  } as unknown as Event;
}

const { ddbMock, usuariosStore, contactoStore, dispositivosStore } = vi.hoisted(() => ({
  ddbMock: { send: vi.fn() },
  usuariosStore: new Map<string, Record<string, unknown>>(),
  contactoStore: new Map<string, Record<string, unknown>>(),
  dispositivosStore: new Map<string, Record<string, unknown>>(),
}));

vi.mock("../src/lib/clients", () => ({
  ddb: ddbMock,
  TABLE: "recetas-test",
  USUARIOS_TABLE: "usuarios-test",
  LIKES_TABLE: "likes-test",
  FAVORITOS_TABLE: "favoritos-test",
  CONTACTO_TABLE: "contacto-test",
  DISPOSITIVOS_TABLE: "dispositivos-test",
  INDICE_RECETA_ID: "recetaId-index",
  INDICE_ACTOR_KEY: "actorKey-index",
  INDICE_USUARIO_ID: "usuarioId-index",
  SEGUIDOS_TABLE: "seguidos",
  INDICE_AUTOR_ID: "autorId-index",
  INDICE_FCM_TOKEN: "fcmToken-index",
}));

import { handler as contactoCrear } from "../src/handlers/contactoCrear";
import { handler as fcmDesasociar } from "../src/handlers/fcmDesasociar";
import { handler as fcmRegistrar } from "../src/handlers/fcmRegistrar";
import { handler as perfilObtener } from "../src/handlers/perfilObtener";
import { handler as registrar } from "../src/handlers/registrar";
import { crearToken } from "../src/lib/jwt";

function parseJson(res: unknown) {
  const r = res as { statusCode: number; body?: string };
  return { statusCode: r.statusCode, body: r.body ? JSON.parse(r.body) : undefined };
}

describe("Unidad 4 handlers: roles, /users/me, /contact y FCM", () => {
  beforeEach(() => {
    usuariosStore.clear();
    contactoStore.clear();
    dispositivosStore.clear();

    ddbMock.send.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const name = cmd.constructor.name;
      const input = cmd.input;
      const table = input.TableName as string;

      if (name === "PutCommand") {
        const item = input.Item as Record<string, unknown>;
        if (table === "usuarios-test") usuariosStore.set(item.correo as string, item);
        if (table === "contacto-test") contactoStore.set(item.contactoId as string, item);
        if (table === "dispositivos-test") {
          dispositivosStore.set(`${item.userId}#${item.fcmToken}`, item);
        }
        return {};
      }

      if (name === "QueryCommand") {
        const values = input.ExpressionAttributeValues as Record<string, unknown>;
        const uid = values[":uid"] as string;
        if (table === "usuarios-test") {
          const encontrados = [...usuariosStore.values()].filter((u) => u.usuarioId === uid);
          return { Items: encontrados };
        }
        if (table === "dispositivos-test") {
          const encontrados = [...dispositivosStore.values()].filter((d) => d.userId === uid);
          return { Items: encontrados };
        }
      }

      if (name === "DeleteCommand") {
        const key = input.Key as Record<string, unknown>;
        if (table === "dispositivos-test") {
          dispositivosStore.delete(`${key.userId}#${key.fcmToken}`);
        }
        return {};
      }

      return {};
    });
  });

  it("POST /register asigna rol EXPLORADOR cuando se solicita y GET /users/me lo devuelve", async () => {
    const regRes = parseJson(
      await registrar(
        eventDe({
          body: {
            nombre: "Ivanna",
            correo: "ivanna@test.com",
            password: "Password123!",
            rol: "EXPLORADOR",
          },
        }),
      ),
    );

    expect(regRes.statusCode).toBe(201);
    expect(regRes.body.usuario.rol).toBe("EXPLORADOR");

    const meRes = parseJson(
      await perfilObtener(
        eventDe({
          headers: { Authorization: `Bearer ${regRes.body.token}` },
        }),
      ),
    );

    expect(meRes.statusCode).toBe(200);
    expect(meRes.body).toEqual({
      id: regRes.body.usuario.id,
      nombre: "Ivanna",
      correo: "ivanna@test.com",
      rol: "EXPLORADOR",
    });
  });

  it("GET /users/me responde 401 sin token", async () => {
    const res = parseJson(await perfilObtener(eventDe({})));
    expect(res.statusCode).toBe(401);
  });

  it("POST /contact valida datos y guarda mensaje con 201", async () => {
    const badRes = parseJson(
      await contactoCrear(
        eventDe({
          body: { nombre: "A", correo: "no-valido", asunto: "Hi", mensaje: "corto" },
        }),
      ),
    );
    expect(badRes.statusCode).toBe(400);

    const okRes = parseJson(
      await contactoCrear(
        eventDe({
          body: {
            nombre: "Andrés Pérez",
            correo: "andres@test.com",
            asunto: "Soporte técnico",
            mensaje: "Tengo una consulta sobre las recetas guardadas en la app.",
          },
        }),
      ),
    );
    expect(okRes.statusCode).toBe(201);
    expect(okRes.body.ok).toBe(true);
    expect(contactoStore.size).toBe(1);
  });

  it("POST y DELETE /notificaciones/token registran y desasocian tokens FCM", async () => {
    const tokenJwt = crearToken("user-fcm-1");

    const reg = parseJson(
      await fcmRegistrar(
        eventDe({
          headers: { Authorization: `Bearer ${tokenJwt}` },
          body: { token: "fcm-device-token-1234567890", plataforma: "ANDROID" },
        }),
      ),
    );
    expect(reg.statusCode).toBe(200);
    expect(dispositivosStore.size).toBe(1);

    const delAll = parseJson(
      await fcmDesasociar(
        eventDe({
          headers: { Authorization: `Bearer ${tokenJwt}` },
        }),
      ),
    );
    expect(delAll.statusCode).toBe(200);
    expect(delAll.body.eliminados).toBe(1);
    expect(dispositivosStore.size).toBe(0);
  });
});
