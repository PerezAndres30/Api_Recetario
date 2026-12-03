import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse } from "yaml";

/** Pares "METODO /ruta" declarados en una plantilla SAM (Path + Method de cada evento HttpApi). */
function rutasDePlantilla(archivo: string): string[] {
  const texto = readFileSync(archivo, "utf8");
  const pares = [...texto.matchAll(/Path: (\S+)\n\s+Method: (\S+)/g)];
  return pares.map(([, ruta, metodo]) => `${metodo!.toUpperCase()} ${ruta}`).sort();
}

function rutasDeOpenApi(): string[] {
  const spec = parse(readFileSync("docs/openapi.yaml", "utf8")) as { paths: Record<string, Record<string, unknown>> };
  const metodos = new Set(["get", "post", "put", "delete", "patch"]);
  return Object.entries(spec.paths)
    .flatMap(([ruta, ops]) => Object.keys(ops).filter((m) => metodos.has(m)).map((m) => `${m.toUpperCase()} ${ruta}`))
    .sort();
}

describe("Documentación OpenAPI", () => {
  it("es una especificación OpenAPI 3 válida", async () => {
    const api = await SwaggerParser.validate("docs/openapi.yaml");
    expect(api.info.title).toBe("Recetario API");
  });

  it("documenta exactamente los endpoints desplegados en template.yaml", () => {
    expect(rutasDeOpenApi()).toEqual(rutasDePlantilla("template.yaml"));
  });

  it("template.yaml y template-learner-lab.yaml exponen las mismas rutas", () => {
    expect(rutasDePlantilla("template-learner-lab.yaml")).toEqual(rutasDePlantilla("template.yaml"));
  });

  it("incluye los endpoints mínimos de la rúbrica: auth, users/me, contact, devices y CRUD de recetas", () => {
    const rutas = rutasDeOpenApi();
    for (const esperado of [
      "POST /register",
      "POST /login",
      "GET /users/me",
      "POST /contact",
      "POST /devices",
      "DELETE /devices",
      "GET /recetas",
      "GET /recetas/{id}",
      "POST /recetas",
      "PUT /recetas/{id}",
      "DELETE /recetas/{id}",
    ]) {
      expect(rutas).toContain(esperado);
    }
  });
});
