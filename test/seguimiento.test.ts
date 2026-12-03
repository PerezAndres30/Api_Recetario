import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cuerpo, evento, ID_A, ID_B, receta, tablaFalsa, tokenDe } from "./ayudas";
import type { SeguimientoItem } from "../src/lib/seguimiento";
import type { UsuarioGuardado } from "../src/lib/sesion";

const mockDynamo = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../src/lib/clients", () => ({
  ddb: mockDynamo,
  TABLE: "recetas",
  USUARIOS_TABLE: "usuarios",
  LIKES_TABLE: "likes",
  FAVORITOS_TABLE: "favoritos",
  SEGUIDOS_TABLE: "seguidos",
  INDICE_RECETA_ID: "recetaId-index",
  INDICE_ACTOR_KEY: "actorKey-index",
  INDICE_USUARIO_ID: "usuarioId-index",
  INDICE_AUTOR_ID: "autorId-index",
}));

import { handler as crearRaw } from "../src/handlers/crear";
import { handler as dejarSeguirRaw } from "../src/handlers/dejarSeguirCocinero";
import { handler as listarRaw } from "../src/handlers/listar";
import { handler as obtenerRaw } from "../src/handlers/obtener";
import { handler as seguidosListarRaw } from "../src/handlers/seguidosListar";
import { handler as seguimientoEstadoRaw } from "../src/handlers/seguimientoEstado";
import { handler as seguirRaw } from "../src/handlers/seguirCocinero";

type Resp = { statusCode: number; body?: string };
const envolver =
  (h: (e: never) => Promise<unknown>) =>
  async (e: unknown): Promise<Resp> =>
    (await h(e as never)) as Resp;
const crear = envolver(crearRaw);
const dejarSeguir = envolver(dejarSeguirRaw);
const listar = envolver(listarRaw);
const obtener = envolver(obtenerRaw);
const seguidosListar = envolver(seguidosListarRaw);
const seguimientoEstado = envolver(seguimientoEstadoRaw);
const seguir = envolver(seguirRaw);

const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; // cocinera
const BETO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; // cocinero
const EXPLORADOR = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"; // usuario de solo lectura
const FANTASMA = "ffffffff-ffff-4fff-8fff-ffffffffffff"; // no existe

const usuario = (usuarioId: string, nombre: string, rol?: "COCINERO" | "EXPLORADOR"): UsuarioGuardado => ({
  correo: `${nombre.toLowerCase()}@correo.com`,
  usuarioId,
  nombre,
  passwordHash: "x",
  rol,
  creadaEn: "2026-11-01T00:00:00.000Z",
});

let seguidos: SeguimientoItem[];

/** Simulador: recetas/usuarios/likes/favoritos vía tablaFalsa; usuarios por índice y SeguidosTable aquí. */
function montar(recetas = [receta({ userId: ANA, recetaId: ID_A, autorNombre: "Ana" })]) {
  const base = tablaFalsa(recetas, {
    usuarios: [usuario(ANA, "Ana"), usuario(BETO, "Beto", "COCINERO"), usuario(EXPLORADOR, "Lola", "EXPLORADOR")],
  });
  mockDynamo.send.mockImplementation(async (c: { constructor: { name: string }; input: Record<string, any> }) => {
    const { input } = c;
    const tipo = c.constructor.name;
    if (tipo === "QueryCommand" && input.IndexName === "usuarioId-index") {
      return { Items: base.usuarios.filter((u) => u.usuarioId === input.ExpressionAttributeValues[":uid"]).slice(0, 1) };
    }
    if (input.TableName === "seguidos") {
      if (tipo === "PutCommand") {
        const ya = seguidos.some((s) => s.seguidorId === input.Item.seguidorId && s.autorId === input.Item.autorId);
        if (ya) throw new ConditionalCheckFailedException({ message: "ya existe", $metadata: {} });
        seguidos.push(input.Item);
        return {};
      }
      if (tipo === "DeleteCommand") {
        seguidos = seguidos.filter((s) => !(s.seguidorId === input.Key.seguidorId && s.autorId === input.Key.autorId));
        return {};
      }
      if (tipo === "GetCommand") {
        return { Item: seguidos.find((s) => s.seguidorId === input.Key.seguidorId && s.autorId === input.Key.autorId) };
      }
      if (tipo === "QueryCommand") {
        if (input.IndexName === "autorId-index") {
          const n = seguidos.filter((s) => s.autorId === input.ExpressionAttributeValues[":a"]).length;
          return { Count: n };
        }
        return { Items: seguidos.filter((s) => s.seguidorId === input.ExpressionAttributeValues[":s"]) };
      }
    }
    return base.send(c as never);
  });
  return base;
}

const conAutor = (token: string | undefined, autorId: string) => ({
  ...evento({ token }),
  pathParameters: { autorId },
});

beforeEach(() => {
  process.env.JWT_SECRET = "una-clave-de-prueba-de-al-menos-32-caracteres";
  seguidos = [];
  mockDynamo.send.mockReset();
  montar();
});

describe("seguir / dejar de seguir", () => {
  it("sigue a un cocinero y es idempotente", async () => {
    const r1 = await seguir(conAutor(tokenDe(BETO), ANA));
    expect(r1.statusCode).toBe(200);
    expect(cuerpo(r1)).toEqual({ autorId: ANA, siguiendo: true });
    const r2 = await seguir(conAutor(tokenDe(BETO), ANA));
    expect(r2.statusCode).toBe(200);
    expect(seguidos).toHaveLength(1);
  });

  it("un usuario EXPLORADOR también puede seguir cocineros", async () => {
    const r = await seguir(conAutor(tokenDe(EXPLORADOR), ANA));
    expect(r.statusCode).toBe(200);
  });

  it("rechaza seguirse a uno mismo (400)", async () => {
    const r = await seguir(conAutor(tokenDe(ANA), ANA));
    expect(r.statusCode).toBe(400);
    expect(seguidos).toHaveLength(0);
  });

  it("404 si el cocinero no existe o no es COCINERO", async () => {
    expect((await seguir(conAutor(tokenDe(ANA), FANTASMA))).statusCode).toBe(404);
    expect((await seguir(conAutor(tokenDe(ANA), EXPLORADOR))).statusCode).toBe(404);
  });

  it("401 sin token y 400 con id inválido", async () => {
    expect((await seguir(conAutor(undefined, ANA))).statusCode).toBe(401);
    expect((await seguir(conAutor(tokenDe(BETO), "no-es-uuid"))).statusCode).toBe(400);
  });

  it("deja de seguir y es idempotente", async () => {
    await seguir(conAutor(tokenDe(BETO), ANA));
    const r1 = await dejarSeguir(conAutor(tokenDe(BETO), ANA));
    expect(cuerpo(r1)).toEqual({ autorId: ANA, siguiendo: false });
    expect((await dejarSeguir(conAutor(tokenDe(BETO), ANA))).statusCode).toBe(200);
    expect(seguidos).toHaveLength(0);
  });
});

describe("consultar seguimiento", () => {
  it("devuelve el estado y el número de seguidores", async () => {
    await seguir(conAutor(tokenDe(BETO), ANA));
    await seguir(conAutor(tokenDe(EXPLORADOR), ANA));
    const r = await seguimientoEstado(conAutor(tokenDe(BETO), ANA));
    expect(cuerpo(r)).toEqual({ autorId: ANA, siguiendo: true, seguidores: 2 });
    const otra = await seguimientoEstado(conAutor(tokenDe(ANA), BETO));
    expect(cuerpo(otra)).toEqual({ autorId: BETO, siguiendo: false, seguidores: 0 });
  });

  it("lista los cocineros seguidos con su nombre", async () => {
    await seguir(conAutor(tokenDe(EXPLORADOR), ANA));
    await seguir(conAutor(tokenDe(EXPLORADOR), BETO));
    const r = await seguidosListar(evento({ token: tokenDe(EXPLORADOR) }));
    const { seguidos: lista } = cuerpo(r);
    expect(lista.map((s: { autorNombre: string }) => s.autorNombre).sort()).toEqual(["Ana", "Beto"]);
    expect((await seguidosListar(evento({}))).statusCode).toBe(401);
  });
});

describe("autor y siguiendoAutor en las recetas", () => {
  it("el catálogo expone autorId/autorNombre y marca siguiendoAutor solo para quien sigue", async () => {
    await seguir(conAutor(tokenDe(BETO), ANA));
    const siguiendo = cuerpo(await listar(evento({ token: tokenDe(BETO) }))).recetas[0];
    expect(siguiendo).toMatchObject({ autorId: ANA, autorNombre: "Ana", siguiendoAutor: true, esPropia: false });
    expect(siguiendo).not.toHaveProperty("userId");

    const visitante = cuerpo(await listar(evento({}))).recetas[0];
    expect(visitante).toMatchObject({ autorId: ANA, autorNombre: "Ana", siguiendoAutor: false });
  });

  it("el detalle también marca siguiendoAutor", async () => {
    await seguir(conAutor(tokenDe(BETO), ANA));
    const r = await obtener(evento({ token: tokenDe(BETO), id: ID_A }));
    expect(cuerpo(r)).toMatchObject({ autorId: ANA, siguiendoAutor: true });
  });

  it("una receta histórica sin autorNombre responde autorNombre null", async () => {
    mockDynamo.send.mockReset();
    montar([receta({ userId: ANA, recetaId: ID_B })]);
    const r = await obtener(evento({ id: ID_B }));
    expect(cuerpo(r)).toMatchObject({ autorId: ANA, autorNombre: null });
  });

  it("al crear una receta se guarda el nombre del autor", async () => {
    const r = await crear(
      evento({
        token: tokenDe(ANA),
        body: {
          titulo: "Chilaquiles",
          ingredientes: [{ nombre: "Totopos", cantidad: "200", unidad: "g" }],
          pasos: ["Servir"],
        },
      }),
    );
    expect(r.statusCode).toBe(201);
    expect(cuerpo(r)).toMatchObject({ autorId: ANA, autorNombre: "Ana", esPropia: true });
  });

  it("si faltara la tabla de seguidos el catálogo sigue respondiendo", async () => {
    const antes = mockDynamo.send.getMockImplementation()!;
    mockDynamo.send.mockImplementation(async (c: { input: Record<string, any> }) => {
      if (c.input.TableName === "seguidos") throw new Error("ResourceNotFoundException");
      return antes(c as never);
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await listar(evento({ token: tokenDe(BETO) }));
    expect(r.statusCode).toBe(200);
    expect(cuerpo(r).recetas[0].siguiendoAutor).toBe(false);
  });
});

import { completarAutorHistorico } from "../src/lib/completarAutorHistorico";

describe("completarAutorHistorico", () => {
  it("dry-run no escribe; --apply completa solo las recetas con usuario existente", async () => {
    mockDynamo.send.mockReset();
    const sinNombre = receta({ userId: ANA, recetaId: ID_A });
    const huerfana = receta({ userId: FANTASMA, recetaId: ID_B });
    const base = montar([sinNombre, huerfana]);
    const escrituras = () =>
      mockDynamo.send.mock.calls.filter(([c]) => c.constructor.name === "UpdateCommand").length;

    mockDynamo.send.mockImplementation(async (c: { constructor: { name: string }; input: Record<string, any> }) => {
      if (c.constructor.name === "ScanCommand") return { Items: [sinNombre, huerfana] };
      if (c.constructor.name === "QueryCommand" && c.input.IndexName === "usuarioId-index") {
        return { Items: base.usuarios.filter((u) => u.usuarioId === c.input.ExpressionAttributeValues[":uid"]) };
      }
      return {};
    });

    expect(await completarAutorHistorico({ dryRun: true })).toEqual({
      dryRun: true, revisadas: 2, actualizadas: 1, sinUsuario: 1,
    });
    expect(escrituras()).toBe(0);

    await completarAutorHistorico({ dryRun: false });
    expect(escrituras()).toBe(1);
  });
});
