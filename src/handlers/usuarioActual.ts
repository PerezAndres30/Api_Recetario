import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, USUARIOS_TABLE } from "../lib/clients";
import { json, withErrors } from "../lib/http";
import { exigirIdentidad } from "../lib/roles";
import type { UsuarioGuardado } from "../lib/sesion";

// GET /users/me  (cualquier identidad válida): perfil y rol. El rol lo decide el servidor, no la app.
//  - cocinero:  { id, rol: "cocinero", nombre, correo }  (Bearer JWT)
//  - visitante: { id, rol: "visitante", nombre: null, correo: null }  (X-Visitor-Token)
export const handler = withErrors(async (event) => {
  const identidad = exigirIdentidad(event);
  if (identidad.rol === "visitante") {
    return json(200, { id: identidad.id, rol: "visitante", nombre: null, correo: null });
  }
  let nombre: string | null = null;
  if (identidad.correo) {
    const r = await ddb.send(new GetCommand({ TableName: USUARIOS_TABLE, Key: { correo: identidad.correo } }));
    const u = r.Item as UsuarioGuardado | undefined;
    // Si el usuario ya no existe o el id no coincide, el token ya no representa una cuenta válida.
    if (u && u.usuarioId === identidad.id) nombre = u.nombre;
    else return json(401, { error: "No autorizado" });
  }
  return json(200, { id: identidad.id, rol: "cocinero", nombre, correo: identidad.correo });
});
