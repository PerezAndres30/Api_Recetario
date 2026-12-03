import { completarAutorHistorico } from "../src/lib/completarAutorHistorico";

/**
 * Completa `autorNombre` en las recetas anteriores al seguimiento de cocineros.
 * Arranca en modo `--dry-run` (solo lectura); para escribir hay que pasar `--apply`.
 * Requiere TABLE_NAME y USUARIOS_TABLE (y credenciales de AWS).
 */
async function main() {
  const apply = process.argv.includes("--apply");
  const dryRun = !apply || process.argv.includes("--dry-run");
  if (!process.env.TABLE_NAME || !process.env.USUARIOS_TABLE) {
    throw new Error("Debes definir TABLE_NAME y USUARIOS_TABLE antes de ejecutar este script.");
  }
  console.info(`Completando autorNombre en recetas históricas (dryRun=${dryRun})...`);
  console.info("Resumen:", JSON.stringify(await completarAutorHistorico({ dryRun }), null, 2));
}

main().catch((err) => {
  console.error("Fallo en el script:", err);
  process.exitCode = 1;
});
