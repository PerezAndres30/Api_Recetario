import { randomUUID } from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { CONTACTOS_TABLE, ddb } from "../lib/clients";
import { json, parseBody, withErrors } from "../lib/http";
import { identidadOpcional } from "../lib/roles";
import { contactoInput } from "../lib/schema";

// POST /contact  (visitante o cocinero; sin credenciales también se acepta, es un formulario público)
// Guarda el mensaje del formulario "Contáctame" en DynamoDB. Un Bearer inválido sí devuelve 401.
export const handler = withErrors(async (event) => {
  const identidad = identidadOpcional(event);
  const { nombre, correo, mensaje } = parseBody(event, contactoInput);

  const contactoId = randomUUID();
  await ddb.send(
    new PutCommand({
      TableName: CONTACTOS_TABLE,
      Item: {
        contactoId,
        nombre,
        correo,
        mensaje,
        rol: identidad?.rol ?? null,
        remitenteId: identidad?.id ?? null,
        creadaEn: new Date().toISOString(),
      },
    }),
  );
  return json(201, { id: contactoId, mensaje: "Mensaje recibido" });
});
