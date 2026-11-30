// Records the README demo on a real website if possible, otherwise on the practice portal.
// Tries IRCTC train search (3x), then India Post PIN finder (2x), then the Demo Seva pension form (2x).
// The first run that succeeds becomes demo/bolo-demo.mp4 + demo/bolo-demo.gif.   Usage: node scripts/record-demo.mjs
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAN = [["irctc", 3], ["indiapost", 2], ["pension", 2]];

for (const [scenario, tries] of PLAN) {
  for (let i = 1; i <= tries; i++) {
    console.log(`\n=== ${scenario}, attempt ${i}/${tries} ===`);
    const r = spawnSync(process.execPath, [path.join(ROOT, "tests", "demo.mjs"), scenario], { cwd: ROOT, stdio: "inherit", timeout: 12 * 60000 });
    if (r.status === 0) {
      for (const ext of ["mp4", "gif", "srt"]) {
        fs.copyFileSync(path.join(ROOT, "demo", `bolo-demo-${scenario}.${ext}`), path.join(ROOT, "demo", `bolo-demo.${ext}`));
      }
      console.log(`\nDemo recorded on "${scenario}". demo/bolo-demo.mp4 and demo/bolo-demo.gif updated.`);
      process.exit(0);
    }
  }
}
console.log("\nNo scenario succeeded; demo/ left unchanged.");
process.exit(1);
