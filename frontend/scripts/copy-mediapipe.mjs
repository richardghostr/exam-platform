// Copie le moteur WebAssembly de MediaPipe dans public/ : la détection de visage tourne dans le navigateur
// de l'étudiant, sans CDN tiers (aucune image ne quitte son poste, aucune dépendance réseau externe).
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@mediapipe", "tasks-vision", "wasm");
const dest = join(root, "public", "proctoring", "wasm");
if (!existsSync(src)) {
  console.warn("copy-mediapipe : @mediapipe/tasks-vision absent, copie ignorée.");
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
for (const f of ["vision_wasm_internal.js", "vision_wasm_internal.wasm"]) copyFileSync(join(src, f), join(dest, f));
console.log("copy-mediapipe : moteur copié dans public/proctoring/wasm");
