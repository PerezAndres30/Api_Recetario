import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, INDICE_AUTOR_ID, SEGUIDOS_TABLE } from "./clients";
import { queryPaginado } from "./dynamo";
import { HttpError } from "./http";
import { buscarUsuarioPorId } from "./usuarios";

/** Registro de SeguidosTable (PK: seguidorId, SK: autorId). */
export interface SeguimientoItem {
  seguidorId: string;
  autorId: string;
  siguiendoDesde: string;
}

export interface EstadoSeguimiento {
  autorId: string;
  siguiendo: boolean;
}

/**
 * Sigue a un cocinero. Idempotente: si ya lo seguía responde igual sin duplicar.
 * Solo se puede seguir a usuarios que existen y son COCINERO, y nunca a uno mismo.
 */
export async function seguirCocinero(seguidorId: string, autorId: string): Promise<EstadoSeguimiento> {
  if (seguidorId === autorId) throw new HttpError(400, "No puedes seguirte a ti mismo");

  const autor = await buscarUsuarioPorId(autorId);
  if (!autor || (autor.rol ?? "COCINERO") !== "COCINERO") {
    throw new HttpError(404, "Cocinero no encontrado");
  }

  const item: SeguimientoItem = { seguidorId, autorId, siguiendoDesde: new Date().toISOString() };
  try {
    await ddb.send(
      new PutCommand({
        TableName: SEGUIDOS_TABLE,
        Item: item,
        ConditionExpression: "attribute_not_exists(autorId)",
      }),
    );
  } catch (err) {
    if (!(err instanceof ConditionalCheckFailedException)) throw err; // ya lo seguía: idempotente
  }
  return { autorId, siguiendo: true };
}

/** Deja de seguir a un cocinero. Idempotente. */
export async function dejarDeSeguirCocinero(seguidorId: string, autorId: string): Promise<EstadoSeguimiento> {
  await ddb.send(new DeleteCommand({ TableName: SEGUIDOS_TABLE, Key: { seguidorId, autorId } }));
  return { autorId, siguiendo: false };
}

export async function contarSeguidores(autorId: string): Promise<number> {
  let total = 0;
  let siguiente: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: SEGUIDOS_TABLE,
        IndexName: INDICE_AUTOR_ID,
        KeyConditionExpression: "autorId = :a",
        ExpressionAttributeValues: { ":a": autorId },
        Select: "COUNT",
        ExclusiveStartKey: siguiente,
      }),
    );
    total += r.Count ?? 0;
    siguiente = r.LastEvaluatedKey;
  } while (siguiente);
  return total;
}

/** Estado de seguimiento de un cocinero para el usuario autenticado, con su número de seguidores. */
export async function consultarSeguimiento(
  seguidorId: string,
  autorId: string,
): Promise<EstadoSeguimiento & { seguidores: number }> {
  const [actual, seguidores] = await Promise.all([
    ddb.send(new GetCommand({ TableName: SEGUIDOS_TABLE, Key: { seguidorId, autorId } })),
    contarSeguidores(autorId),
  ]);
  return { autorId, siguiendo: Boolean(actual.Item), seguidores };
}

/** Ids de los usuarios que siguen a un cocinero (para avisarles cuando publica). */
export async function listarSeguidoresIds(autorId: string): Promise<string[]> {
  const items = await queryPaginado<{ seguidorId: string }>({
    TableName: SEGUIDOS_TABLE,
    IndexName: INDICE_AUTOR_ID,
    KeyConditionExpression: "autorId = :a",
    ExpressionAttributeValues: { ":a": autorId },
  });
  return items.map((i) => i.seguidorId);
}

export interface CocineroSeguido {
  autorId: string;
  autorNombre: string | null;
  siguiendoDesde: string;
}

/** Cocineros que sigue el usuario, del más reciente al más antiguo. */
export async function listarSeguidos(seguidorId: string): Promise<CocineroSeguido[]> {
  const items = await queryPaginado<SeguimientoItem>({
    TableName: SEGUIDOS_TABLE,
    KeyConditionExpression: "seguidorId = :s",
    ExpressionAttributeValues: { ":s": seguidorId },
  });
  const ordenados = [...items].sort((a, b) => b.siguiendoDesde.localeCompare(a.siguiendoDesde));
  return Promise.all(
    ordenados.map(async (i) => ({
      autorId: i.autorId,
      autorNombre: (await buscarUsuarioPorId(i.autorId))?.nombre ?? null,
      siguiendoDesde: i.siguiendoDesde,
    })),
  );
}

/**
 * Ids de los cocineros que sigue el usuario, para marcar siguiendoAutor en las recetas.
 * Un fallo aquí nunca debe romper el catálogo (p. ej. si la tabla aún no está desplegada).
 */
export async function consultarSeguidosIds(seguidorId: string | null): Promise<Set<string>> {
  if (!seguidorId) return new Set();
  try {
    const items = await queryPaginado<{ autorId: string }>({
      TableName: SEGUIDOS_TABLE,
      KeyConditionExpression: "seguidorId = :s",
      ExpressionAttributeValues: { ":s": seguidorId },
      ProjectionExpression: "autorId",
    });
    return new Set(items.map((i) => i.autorId));
  } catch (err) {
    console.warn("No se pudo consultar los seguidos; se responde siguiendoAutor=false", err);
    return new Set();
  }
}
