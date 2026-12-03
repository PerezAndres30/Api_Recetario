import { ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./clients";
import type { Receta } from "./schema";
import { buscarUsuarioPorId } from "./usuarios";

export interface ResumenCompletarAutor {
  dryRun: boolean;
  revisadas: number;
  actualizadas: number;
  sinUsuario: number;
}

/**
 * Completa `autorNombre` en las recetas creadas antes de exponer al autor. El autorId no necesita
 * migración (es el userId de la receta). Idempotente: solo toca recetas sin autorNombre.
 */
export async function completarAutorHistorico({ dryRun }: { dryRun: boolean }): Promise<ResumenCompletarAutor> {
  const resumen: ResumenCompletarAutor = { dryRun, revisadas: 0, actualizadas: 0, sinUsuario: 0 };
  const nombres = new Map<string, string | null>();
  let siguiente: Record<string, unknown> | undefined;

  do {
    const r = await ddb.send(
      new ScanCommand({
        TableName: TABLE,
        FilterExpression: "attribute_not_exists(autorNombre)",
        ExclusiveStartKey: siguiente,
      }),
    );
    for (const receta of (r.Items ?? []) as Receta[]) {
      resumen.revisadas++;
      if (!nombres.has(receta.userId)) {
        nombres.set(receta.userId, (await buscarUsuarioPorId(receta.userId))?.nombre ?? null);
      }
      const nombre = nombres.get(receta.userId);
      if (!nombre) {
        resumen.sinUsuario++;
        continue;
      }
      if (!dryRun) {
        await ddb.send(
          new UpdateCommand({
            TableName: TABLE,
            Key: { userId: receta.userId, recetaId: receta.recetaId },
            UpdateExpression: "SET autorNombre = :n",
            ConditionExpression: "attribute_exists(recetaId) AND attribute_not_exists(autorNombre)",
            ExpressionAttributeValues: { ":n": nombre },
          }),
        );
      }
      resumen.actualizadas++;
    }
    siguiente = r.LastEvaluatedKey;
  } while (siguiente);

  return resumen;
}
