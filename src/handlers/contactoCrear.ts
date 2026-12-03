import { randomUUID } from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { CONTACTO_TABLE, ddb } from "../lib/clients";
import { getUserIdOpcional, json, parseBody, withErrors } from "../lib/http";
import { contactoInput } from "../lib/schema";

// POST /contact  (público o autenticado; guarda la solicitud en ContactoTable)
export const handler = withErrors(async (event) => {
  const { nombre, correo, asunto, mensaje } = parseBody(event, contactoInput);
  const usuarioId = getUserIdOpcional(event);
  const contactoId = randomUUID();

  await ddb.send(
    new PutCommand({
      TableName: CONTACTO_TABLE,
      Item: {
        contactoId,
        nombre,
        correo,
        asunto,
        mensaje,
        usuarioId: usuarioId ?? undefined,
        creadaEn: new Date().toISOString(),
      },
    }),
  );

  return json(201, {
    ok: true,
    id: contactoId,
    mensaje: "Mensaje recibido correctamente",
  });
});
