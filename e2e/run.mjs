// Runs every browser test against a production build of the site that talks
// to local stand-ins (e2e/fake.mjs), never to the real database.
//
//   npm run e2e                 build with test settings, then run them all
//   npm run e2e -- counter      only the tests whose file name has "counter"
//   npm run e2e -- --no-build   skip the build (the last build must be a test build)
//
// The build here replaces .next, so run `npm run build` again before anything
// that needs the real one.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./fake.mjs";

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith("--"));
const tests = fs.readdirSync(path.join(ROOT, "e2e")).filter((f) => f.endsWith(".mjs") && !["fake.mjs", "run.mjs"].includes(f) && (only.length === 0 || only.some((o) => f.includes(o)))).sort();
if (tests.length === 0) {
  console.error("No browser test matches.");
  process.exit(2);
}

// The stand-ins listen on fixed local ports; nothing in a test build points at the live site.
const TEST_ENV = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" };
const node = [process.execPath, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

if (!args.includes("--no-build")) {
  console.log("Building with test settings...");
  const b = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { cwd: ROOT, env: { ...process.env, ...TEST_ENV }, stdio: ["ignore", "pipe", "inherit"] });
  if (b.status !== 0) {
    console.error(b.stdout?.toString().split("\n").slice(-30).join("\n"));
    console.error("The test build failed.");
    process.exit(1);
  }
}

const failedTests = [];
for (const t of tests) {
  console.log(`\n== ${t}`);
  const r = spawnSync(node[0], [node[1], path.join("e2e", t)], { cwd: ROOT, env: process.env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const lines = (r.stdout ?? "").split("\n");
  const passes = lines.filter((l) => l.startsWith("PASS")).length;
  // Show what failed in full; a pass is only counted.
  const rest = lines.filter((l) => l.trim() && !l.startsWith("PASS"));
  if (r.status !== 0) {
    console.log(rest.join("\n"));
    if (r.stderr) console.log(r.stderr.split("\n").slice(-20).join("\n"));
    failedTests.push(t);
  }
  console.log(`${r.status === 0 ? "passed" : "FAILED"}: ${passes} checks passed`);
}

console.log(failedTests.length ? `\n${failedTests.length} of ${tests.length} browser tests FAILED: ${failedTests.join(", ")}` : `\nAll ${tests.length} browser tests passed.`);
process.exit(failedTests.length ? 1 : 0);
