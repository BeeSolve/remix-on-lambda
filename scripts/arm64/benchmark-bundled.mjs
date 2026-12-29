// Cold start benchmark for the bundled handler. Forces a new execution environment by changing a
// NONCE environment variable (keeping the variant's other variables), then invokes once (cold) and
// once more (warm). Variants are interleaved. Usage: node bench.mjs [iterations]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const N = Number(process.argv[2] ?? 15);
const REGION = "eu-central-1";
const env = { ...process.env, AWS_PROFILE: process.env.AWS_PROFILE ?? "kiro-sandbox", AWS_REGION: REGION, AWS_DEFAULT_REGION: REGION, AWS_PAGER: "" };
const VARIANTS = {
  "bench-node": { ORIGIN_TOKEN: "bench-token" },
  "bench-node-tsx": { ORIGIN_TOKEN: "bench-token", NODE_OPTIONS: "--import=remix/node-tsx" },
  "bench-bun": { ORIGIN_TOKEN: "bench-token" },
};
function aws(...args) {
  for (let attempt = 1; ; attempt++) {
    try {
      return execFileSync("aws", [...args, "--region", REGION], { env, encoding: "utf8", maxBuffer: 1 << 26, timeout: 120000 });
    } catch (error) {
      if (attempt >= 4) throw error;
      console.log(`retry ${attempt} of ${args.slice(0, 2).join(" ")}: ${String(error.message).split("\n")[0].slice(0, 120)}`);
    }
  }
}
mkdirSync(join(DIR, "out"), { recursive: true });

function invoke(fn, tag) {
  const outFile = join(DIR, "out", `${fn}-${tag}.json`);
  const res = JSON.parse(aws("lambda", "invoke", "--function-name", fn, "--cli-binary-format", "raw-in-base64-out",
    "--payload", `file://${join(DIR, "ev.json")}`, "--log-type", "Tail", "--output", "json", outFile));
  const log = Buffer.from(res.LogResult ?? "", "base64").toString();
  const body = JSON.parse(readFileSync(outFile, "utf8"));
  const num = (re) => { const m = log.match(re); return m ? Number(m[1]) : null; };
  return { statusCode: body.statusCode, functionError: res.FunctionError ?? null,
    duration: num(/\tDuration: ([\d.]+) ms/), init: num(/Init Duration: ([\d.]+) ms/), maxMem: num(/Max Memory Used: ([\d.]+) MB/) };
}

const rows = [];
for (let i = 1; i <= N; i++) {
  for (const [fn, vars] of Object.entries(VARIANTS)) {
    aws("lambda", "update-function-configuration", "--function-name", fn,
      "--environment", JSON.stringify({ Variables: { ...vars, BENCH_NONCE: `${Date.now()}-${i}` } }), "--output", "json");
    aws("lambda", "wait", "function-updated-v2", "--function-name", fn);
    const cold = invoke(fn, "cold");
    const warm = invoke(fn, "warm");
    rows.push({ variant: fn, iteration: i, cold, warm, coldTotal: cold.init != null && cold.duration != null ? cold.init + cold.duration : null });
    console.log(`${i}/${N} ${fn} init=${cold.init} dur=${cold.duration} warm=${warm.duration} status=${cold.statusCode}`);
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const k = (s.length - 1) * p; const f = Math.floor(k); return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (k - f); };
const stats = (a) => ({ n: a.length, min: Math.min(...a), median: q(a, .5), p90: q(a, .9), max: Math.max(...a) });
const summary = {};
for (const fn of Object.keys(VARIANTS)) {
  const r = rows.filter((x) => x.variant === fn);
  summary[fn] = { init: stats(r.map((x) => x.cold.init)), coldDuration: stats(r.map((x) => x.cold.duration)),
    coldTotal: stats(r.map((x) => x.coldTotal)), warmDuration: stats(r.map((x) => x.warm.duration)), maxMem: stats(r.map((x) => x.cold.maxMem)),
    failures: r.filter((x) => x.cold.statusCode !== 200 || x.cold.functionError != null).length };
}
writeFileSync(join(DIR, "bundled-1024.json"), JSON.stringify({ region: REGION, memoryMb: 1024, architecture: "arm64", iterations: N, date: new Date().toISOString(), summary, rows }, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 1));
