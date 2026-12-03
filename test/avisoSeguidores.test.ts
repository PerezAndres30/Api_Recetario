import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "../src/lib/http";

process.env.JWT_SECRET = "una-clave-de-prueba-de-al-menos-32-caracteres";

const { ddbMock, enviar, configurado } = vi.hoisted(() => ({
  ddbMock: { send: vi.fn() },
  enviar: vi.fn(),
  configurado: { valor: true },
}));

vi.mock("../src/lib/clients", () => ({
  ddb: ddbMock,
  TABLE: "recetas-test",
  USUARIOS_TABLE: "usuarios-test",
  SEGUIDOS_TABLE: "seguidos-test",
  INDICE_AUTOR_ID: "autorId-index",
  INDICE_USUARIO_ID: "usuarioId-index",
  INDICE_RECETA_ID: "recetaId-index",
}));
vi.mock("../src/lib/fcm", () => ({
  fcmConfigurado: () => configurado.valor,
  enviarNotificacionFcm: enviar,
}));

import { handler as crear } from "../src/handlers/crear";
import { crearToken } from "../src/lib/jwt";

const AUTOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cuerpo = {
  titulo: "Pozole rojo",
  categoria: "comida",
  tiempoMinutos: 90,
  porciones: 6,
  ingredientes: [{ nombre: "Maíz pozolero", cantidad: "1", unidad: "kg" }],
  pasos: ["Cocer el maíz"],
};
const evento = (rol: "COCINERO" | "EXPLORADOR" = "COCINERO"): Event =>
  ({
    headers: { Authorization: `Bearer ${crearToken(AUTOR, rol)}` },
    body: JSON.stringify(cuerpo),
  }) as unknown as Event;

describe("Evento de negocio: un cocinero publica una receta", () => {
  beforeEach(() => {
    enviar.mockReset();
    ddbMock.send.mockReset();
    enviar.mockResolvedValue(1);
    configurado.valor = true;
    ddbMock.send.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, any> }) => {
      const name = cmd.constructor.name;
      if (name === "QueryCommand" && cmd.input.TableName === "usuarios-test") {
        return { Items: [{ usuarioId: AUTOR, nombre: "Andrés", correo: "a@test.com" }] };
      }
      if (name === "QueryCommand" && cmd.input.TableName === "seguidos-test") {
        return { Items: [{ seguidorId: "seg-1" }, { seguidorId: "seg-2" }] };
      }
      return {}; // GetCommand de buscarReceta (no existe) y PutCommand
    });
  });

  it("avisa por push a cada seguidor con el id de la receta para abrir su detalle", async () => {
    const res = (await crear(evento())) as { statusCode: number };
    expect(res.statusCode).toBe(201);
    expect(enviar).toHaveBeenCalledTimes(2);
    const [destino, titulo, cuerpoMsg, data, canal] = enviar.mock.calls[0]!;
    expect(destino).toBe("seg-1");
    expect(titulo).toContain("Andrés");
    expect(cuerpoMsg).toBe("Pozole rojo");
    expect(data).toMatchObject({ tipo: "NUEVA_RECETA" });
    expect(data.recetaId).toMatch(/^[0-9a-f-]{36}$/);
    expect(canal).toBe("recomendaciones");
  });

  it("si FCM falla, la receta se crea igual (201)", async () => {
    enviar.mockRejectedValue(new Error("FCM caído"));
    const res = (await crear(evento())) as { statusCode: number };
    expect(res.statusCode).toBe(201);
  });

  it("sin credenciales de Firebase no consulta seguidores ni envía", async () => {
    configurado.valor = false;
    const res = (await crear(evento())) as { statusCode: number };
    expect(res.statusCode).toBe(201);
    expect(enviar).not.toHaveBeenCalled();
    const consultasSeguidos = ddbMock.send.mock.calls.filter(
      ([c]) => (c as { input: { TableName?: string } }).input.TableName === "seguidos-test",
    );
    expect(consultasSeguidos).toHaveLength(0);
  });

  it("un EXPLORADOR no puede crear (403) y no dispara notificaciones", async () => {
    const res = (await crear(evento("EXPLORADOR"))) as { statusCode: number };
    expect(res.statusCode).toBe(403);
    expect(enviar).not.toHaveBeenCalled();
  });
});
