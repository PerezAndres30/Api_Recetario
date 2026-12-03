import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "../src/lib/http";

process.env.JWT_SECRET = "una-clave-de-prueba-de-al-menos-32-caracteres";

const { ddbMock, tokens, enviarMulticast, initializeAppMock } = vi.hoisted(() => ({
  ddbMock: { send: vi.fn() },
  tokens: new Set<string>(),
  enviarMulticast: vi.fn(),
  initializeAppMock: vi.fn((_opts: unknown, nombre: string) => ({ name: nombre })),
}));

vi.mock("../src/lib/clients", () => ({
  ddb: ddbMock,
  DISPOSITIVOS_TABLE: "dispositivos-test",
  TABLE: "recetas-test",
  USUARIOS_TABLE: "usuarios-test",
  SEGUIDOS_TABLE: "seguidos-test",
  INDICE_AUTOR_ID: "autorId-index",
  INDICE_USUARIO_ID: "usuarioId-index",
}));

// Firebase Admin SDK simulado: nunca se contacta a Google en las pruebas.
vi.mock("firebase-admin/app", () => ({
  cert: (c: unknown) => c,
  getApp: vi.fn(() => {
    throw new Error("no inicializada");
  }),
  initializeApp: initializeAppMock,
}));
vi.mock("firebase-admin/messaging", () => ({
  getMessaging: () => ({ sendEachForMulticast: enviarMulticast }),
}));

import { handler as fcmDesasociar } from "../src/handlers/fcmDesasociar";
import { handler as fcmRegistrar } from "../src/handlers/fcmRegistrar";
import { enviarNotificacionFcm, fcmConfigurado } from "../src/lib/fcm";
import { crearToken } from "../src/lib/jwt";

const CUENTA = JSON.stringify({
  project_id: "recetario-test",
  client_email: "firebase-adminsdk@recetario-test.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n",
});

function evento(opts: { token?: string; body?: unknown; query?: Record<string, string> }): Event {
  return {
    headers: opts.token ? { Authorization: `Bearer ${opts.token}` } : {},
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    queryStringParameters: opts.query,
  } as unknown as Event;
}

const parse = (res: unknown) => {
  const r = res as { statusCode: number; body?: string };
  return { statusCode: r.statusCode, body: r.body ? JSON.parse(r.body) : undefined };
};

describe("Dispositivos y notificaciones push (FCM con Firebase Admin SDK)", () => {
  beforeEach(() => {
    tokens.clear();
    enviarMulticast.mockReset();
    initializeAppMock.mockClear();
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    ddbMock.send.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, any> }) => {
      const name = cmd.constructor.name;
      const input = cmd.input;
      if (name === "PutCommand") tokens.add(input.Item.fcmToken);
      if (name === "DeleteCommand") tokens.delete(input.Key.fcmToken);
      if (name === "QueryCommand") return { Items: [...tokens].map((fcmToken) => ({ fcmToken })) };
      return {};
    });
  });

  it("POST /devices exige sesión: sin token responde 401", async () => {
    const res = parse(await fcmRegistrar(evento({ body: { token: "fcm-device-token-1234567890" } })));
    expect(res.statusCode).toBe(401);
  });

  it("POST /devices rechaza un token FCM inválido con 400 y detalles", async () => {
    const res = parse(
      await fcmRegistrar(evento({ token: crearToken("u1"), body: { token: "corto" } })),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.detalles[0].campo).toBe("token");
  });

  it("DELETE /devices?token= desasocia solo ese dispositivo", async () => {
    const jwt = crearToken("u1");
    await fcmRegistrar(evento({ token: jwt, body: { token: "token-aaaaaaaaaaaa" } }));
    await fcmRegistrar(evento({ token: jwt, body: { token: "token-bbbbbbbbbbbb" } }));
    expect(tokens.size).toBe(2);

    const res = parse(await fcmDesasociar(evento({ token: jwt, query: { token: "token-aaaaaaaaaaaa" } })));
    expect(res.statusCode).toBe(200);
    expect([...tokens]).toEqual(["token-bbbbbbbbbbbb"]);
  });

  it("sin cuenta de servicio no envía nada ni falla", async () => {
    expect(fcmConfigurado()).toBe(false);
    tokens.add("token-aaaaaaaaaaaa");
    await expect(enviarNotificacionFcm("u1", "Hola", "Mundo")).resolves.toBe(0);
    expect(enviarMulticast).not.toHaveBeenCalled();
  });

  it("envía con Admin SDK: título, datos para abrir la pantalla y canal de la app", async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = CUENTA;
    tokens.add("token-aaaaaaaaaaaa");
    enviarMulticast.mockResolvedValue({ successCount: 1, failureCount: 0, responses: [{ success: true }] });

    expect(fcmConfigurado()).toBe(true);
    const enviados = await enviarNotificacionFcm(
      "autor-1",
      "¡Nuevo me gusta en tu receta!",
      'A alguien le gustó "Pastel"',
      { recetaId: "r-1", tipo: "LIKE" },
      "likes",
    );

    expect(enviados).toBe(1);
    const mensaje = enviarMulticast.mock.calls[0]![0];
    expect(mensaje.tokens).toEqual(["token-aaaaaaaaaaaa"]);
    expect(mensaje.notification).toEqual({ title: "¡Nuevo me gusta en tu receta!", body: 'A alguien le gustó "Pastel"' });
    expect(mensaje.data).toEqual({ recetaId: "r-1", tipo: "LIKE" });
    expect(mensaje.android.notification.channelId).toBe("likes");
    // La clave privada se normaliza (saltos de línea escapados en la variable de entorno).
    const credencial = initializeAppMock.mock.calls[0]![0] as { credential: { privateKey: string } };
    expect(credencial.credential.privateKey).toContain("\nabc\n");
  });

  it("acepta la cuenta de servicio codificada en base64", () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = Buffer.from(CUENTA).toString("base64");
    expect(fcmConfigurado()).toBe(true);
  });

  it("desasocia automáticamente los tokens que FCM reporta como caducados", async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = CUENTA;
    tokens.add("token-vigente-0001");
    tokens.add("token-caducado-001");
    enviarMulticast.mockImplementation(async ({ tokens: lista }: { tokens: string[] }) => ({
      successCount: 1,
      failureCount: 1,
      responses: lista.map((t) =>
        t === "token-caducado-001"
          ? { success: false, error: { code: "messaging/registration-token-not-registered" } }
          : { success: true },
      ),
    }));

    const enviados = await enviarNotificacionFcm("u1", "t", "c");
    expect(enviados).toBe(1);
    expect([...tokens]).toEqual(["token-vigente-0001"]);
  });
});
