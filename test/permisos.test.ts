import { beforeEach, describe, expect, it, vi } from "vitest";
import { evento, ID_A, receta, tablaFalsa } from "./ayudas";
import { crearToken, leerRolToken } from "../src/lib/jwt";

const mockDynamo = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../src/lib/clients", () => ({
  ddb: mockDynamo,
  TABLE: "recetas",
  USUARIOS_TABLE: "usuarios",
  LIKES_TABLE: "likes",
  FAVORITOS_TABLE: "favoritos",
  INDICE_RECETA_ID: "recetaId-index",
  INDICE_ACTOR_KEY: "actorKey-index",
  SEGUIDOS_TABLE: "seguidos",
  INDICE_AUTOR_ID: "autorId-index",
  INDICE_USUARIO_ID: "usuarioId-index",
}));

import { handler as actualizar } from "../src/handlers/actualizar";
import { handler as crear } from "../src/handlers/crear";
import { handler as eliminar } from "../src/handlers/eliminar";
import { handler as imagenFirma } from "../src/handlers/imagenFirma";

const body = { titulo: "Sopa", ingredientes: [{ nombre: "Agua" }], pasos: ["Hervir"] };

describe("roles aplicados por el servidor", () => {
  beforeEach(() => {
    mockDynamo.send.mockReset();
    mockDynamo.send.mockImplementation(tablaFalsa([receta({ userId: "ana", recetaId: ID_A })]).send);
  });

  it("el token lleva el rol; sin rol (tokens viejos) = COCINERO", () => {
    expect(leerRolToken(crearToken("ana", "EXPLORADOR"))).toBe("EXPLORADOR");
    expect(leerRolToken(crearToken("ana"))).toBe("COCINERO");
    expect(leerRolToken("basura")).toBeNull();
  });

  it("sin token 401; EXPLORADOR 403; COCINERO permitido", async () => {
    const explorador = crearToken("ana", "EXPLORADOR");
    const cocinero = crearToken("ana", "COCINERO");
    expect(await crear(evento({ body }))).toMatchObject({ statusCode: 401 });
    expect(await crear(evento({ token: "malo", body }))).toMatchObject({ statusCode: 401 });
    expect(await crear(evento({ token: explorador, body }))).toMatchObject({ statusCode: 403 });
    expect(await actualizar(evento({ token: explorador, id: ID_A, body }))).toMatchObject({ statusCode: 403 });
    expect(await eliminar(evento({ token: explorador, id: ID_A }))).toMatchObject({ statusCode: 403 });
    expect(await imagenFirma(evento({ token: explorador, id: ID_A }))).toMatchObject({ statusCode: 403 });
    expect(await crear(evento({ token: cocinero, body }))).toMatchObject({ statusCode: 201 });
  });
});
