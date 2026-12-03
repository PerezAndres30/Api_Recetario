import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { firmarVisitorToken } from "../src/lib/http";
import { cuerpo, evento, ID_A, receta, tablaFalsa, tokenDe, VISITOR_1 } from "./ayudas";

const mockDynamo = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../src/lib/clients", () => ({
  ddb: mockDynamo,
  TABLE: "recetas",
  USUARIOS_TABLE: "usuarios",
  LIKES_TABLE: "likes",
  FAVORITOS_TABLE: "favoritos",
  CONTACTOS_TABLE: "contactos",
  DISPOSITIVOS_TABLE: "dispositivos",
  INDICE_RECETA_ID: "recetaId-index",
  INDICE_ACTOR_KEY: "actorKey-index",
}));

import { handler as contacto } from "../src/handlers/contacto";
import { handler as crear } from "../src/handlers/crear";
import { handler as actualizar } from "../src/handlers/actualizar";
import { handler as eliminar } from "../src/handlers/eliminar";
import { handler as dispositivoQuitar } from "../src/handlers/dispositivoQuitar";
import { handler as dispositivoRegistrar } from "../src/handlers/dispositivoRegistrar";
import { handler as likeDar } from "../src/handlers/likeDar";
import { handler as usuarioActual } from "../src/handlers/usuarioActual";
import { crearToken, leerClaims } from "../src/lib/jwt";

const USUARIO = { correo: "ana@x.com", usuarioId: "ana", nombre: "Ana", passwordHash: "x", creadaEn: "2026-01-01" };
const RECETA_OK = {
  titulo: "Sopa",
  ingredientes: [{ nombre: "Agua" }],
  pasos: ["Hervir"],
};
const FCM_VARS = ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"];

describe("Unidad 4: roles visitante / cocinero", () => {
  let visitante: string;
  beforeEach(() => {
    mockDynamo.send.mockReset();
    visitante = firmarVisitorToken(VISITOR_1);
  });

  it("el token de usuario lleva rol cocinero; los tokens viejos sin rol también lo son", () => {
    expect(leerClaims(crearToken("ana", "ana@x.com"))).toMatchObject({ sub: "ana", rol: "cocinero", correo: "ana@x.com" });
    expect(leerClaims(crearToken("ana"))?.rol).toBe("cocinero");
  });

  it("escribir recetas: sin credenciales 401, visitante 403, cocinero permitido", async () => {
    mockDynamo.send.mockImplementation(tablaFalsa([receta({ userId: "ana", recetaId: ID_A })]).send);
    expect(await crear(evento({ body: RECETA_OK }))).toMatchObject({ statusCode: 401 });
    expect(await crear(evento({ visitorToken: visitante, body: RECETA_OK }))).toMatchObject({ statusCode: 403 });
    expect(await actualizar(evento({ visitorToken: visitante, id: ID_A, body: RECETA_OK }))).toMatchObject({ statusCode: 403 });
    expect(await eliminar(evento({ visitorToken: visitante, id: ID_A }))).toMatchObject({ statusCode: 403 });
    expect(await crear(evento({ token: tokenDe("ana"), body: RECETA_OK }))).toMatchObject({ statusCode: 201 });
    expect(await crear(evento({ token: "basura", body: RECETA_OK }))).toMatchObject({ statusCode: 401 });
  });

  it("GET /users/me devuelve el rol según la identidad", async () => {
    mockDynamo.send.mockImplementation(tablaFalsa([], { usuarios: [USUARIO] }).send);
    expect(await usuarioActual(evento({}))).toMatchObject({ statusCode: 401 });
    const v = await usuarioActual(evento({ visitorToken: visitante }));
    expect(cuerpo(v as { body: string })).toMatchObject({ id: VISITOR_1, rol: "visitante" });
    const c = await usuarioActual(evento({ token: crearToken("ana", "ana@x.com") }));
    expect(cuerpo(c as { body: string })).toEqual({ id: "ana", rol: "cocinero", nombre: "Ana", correo: "ana@x.com" });
  });

  it("POST /contact valida, guarda y acepta visitante, cocinero o anónimo", async () => {
    mockDynamo.send.mockResolvedValue({});
    const valido = { nombre: "Luis", correo: "LUIS@x.com", mensaje: "Hola" };
    expect(await contacto(evento({ body: { ...valido, correo: "no" } }))).toMatchObject({ statusCode: 400 });
    expect(await contacto(evento({ body: { ...valido, mensaje: "" } }))).toMatchObject({ statusCode: 400 });
    expect(await contacto(evento({ token: "malo", body: valido }))).toMatchObject({ statusCode: 401 });
    const r = await contacto(evento({ visitorToken: visitante, body: valido }));
    expect(r).toMatchObject({ statusCode: 201 });
    const item = mockDynamo.send.mock.calls.at(-1)![0].input.Item;
    expect(item).toMatchObject({ correo: "luis@x.com", rol: "visitante", remitenteId: VISITOR_1 });
    expect(await contacto(evento({ body: valido }))).toMatchObject({ statusCode: 201 });
  });

  it("dispositivos FCM: solo cocinero registra y quita su token", async () => {
    mockDynamo.send.mockResolvedValue({});
    const body = { token: "t".repeat(40) };
    expect(await dispositivoRegistrar(evento({ body }))).toMatchObject({ statusCode: 401 });
    expect(await dispositivoRegistrar(evento({ visitorToken: visitante, body }))).toMatchObject({ statusCode: 403 });
    expect(await dispositivoRegistrar(evento({ token: tokenDe("ana"), body: { token: "corto" } }))).toMatchObject({ statusCode: 400 });
    expect(await dispositivoRegistrar(evento({ token: tokenDe("ana"), body }))).toMatchObject({ statusCode: 200 });
    expect(mockDynamo.send.mock.calls.at(-1)![0].input.Item).toMatchObject({ userId: "ana", token: body.token });

    const quitar = (t: string, token?: string) => {
      const e = evento({ token });
      e.pathParameters = { token: encodeURIComponent(t) };
      return dispositivoQuitar(e);
    };
    expect(await quitar("a:b-c", undefined)).toMatchObject({ statusCode: 401 });
    expect(await quitar("a:b-c", tokenDe("ana"))).toMatchObject({ statusCode: 204 });
    expect(mockDynamo.send.mock.calls.at(-1)![0].input.Key).toEqual({ userId: "ana", token: "a:b-c" });
  });
});

describe("Unidad 4: push al recibir like", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    mockDynamo.send.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    FCM_VARS.forEach((v) => delete process.env[v]);
  });

  it("sin Firebase configurado el like funciona y no hay llamadas a FCM", async () => {
    const t = tablaFalsa([receta({ userId: "ana", recetaId: ID_A })]);
    mockDynamo.send.mockImplementation(t.send);
    const r = await likeDar(evento({ id: ID_A, visitorToken: firmarVisitorToken(VISITOR_1) }));
    expect(r).toMatchObject({ statusCode: 200 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("con Firebase: notifica al dueño solo con like nuevo y no a sí mismo", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.FIREBASE_PROJECT_ID = "demo";
    process.env.FIREBASE_CLIENT_EMAIL = "sa@demo.iam.gserviceaccount.com";
    process.env.FIREBASE_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString().replace(/\n/g, "\\n");

    const t = tablaFalsa([receta({ userId: "ana", recetaId: ID_A, titulo: "Sopa" })]);
    mockDynamo.send.mockImplementation(async (c: { constructor: { name: string }; input: Record<string, unknown> }) =>
      c.input.TableName === "dispositivos" && c.constructor.name === "QueryCommand"
        ? { Items: [{ userId: "ana", token: "TOKEN-ANA" }] }
        : t.send(c as never),
    );
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes("oauth2")
        ? { ok: true, json: async () => ({ access_token: "acc", expires_in: 3600 }) }
        : { ok: true, status: 200, text: async () => "{}" },
    );

    const visitor = firmarVisitorToken(VISITOR_1);
    await likeDar(evento({ id: ID_A, visitorToken: visitor }));
    const envios = fetchMock.mock.calls.filter(([u]) => String(u).includes("messages:send"));
    expect(envios).toHaveLength(1);
    expect(JSON.parse(envios[0]![1].body).message).toMatchObject({
      token: "TOKEN-ANA",
      data: { tipo: "like", recetaId: ID_A },
    });

    await likeDar(evento({ id: ID_A, visitorToken: visitor })); // repetido: idempotente, sin push
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("messages:send"))).toHaveLength(1);

    await likeDar(evento({ id: ID_A, token: tokenDe("ana") })); // like propio: sin push
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes("messages:send"))).toHaveLength(1);
  });

  it("si FCM falla, el like igual responde 200", async () => {
    process.env.FIREBASE_PROJECT_ID = "demo";
    process.env.FIREBASE_CLIENT_EMAIL = "x@y";
    process.env.FIREBASE_PRIVATE_KEY = "no-es-una-llave";
    mockDynamo.send.mockImplementation(async (c: { constructor: { name: string }; input: Record<string, unknown> }) =>
      c.input.TableName === "dispositivos" ? { Items: [{ userId: "ana", token: "T" }] } : tablaFalsa([receta({ userId: "ana", recetaId: ID_A })]).send(c as never),
    );
    const r = await likeDar(evento({ id: ID_A, visitorToken: firmarVisitorToken(VISITOR_1) }));
    expect(r).toMatchObject({ statusCode: 200 });
  });
});
