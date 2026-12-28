// Cold start benchmark. Forces a new execution environment by changing the BENCH_NONCE
// environment variable, then invokes once (cold) and once more (warm).
// Variants are interleaved round-robin. Usage: node scripts/benchmark.mjs [iterations]
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const N = Number(process.argv[2] ?? 15);
const REGION = "eu-central-1";
const AWS = "aws";
const env = { ...process.env, AWS_PROFILE: process.env.AWS_PROFILE ?? "kiro-sandbox", AWS_REGION: REGION, AWS_DEFAULT_REGION: REGION, AWS_PAGER: "" };
const EVENT = join(ROOT, ".work/ev.json");
const MEM = Number(process.env.MEM ?? 1024);
const OUT = join(ROOT, `.work/x86_64/bench-${MEM}`);
mkdirSync(OUT, { recursive: true });

// Extra environment variables that must be kept next to BENCH_NONCE.
const VARIANTS = {
  "x86-cmr-node26": {},
  "x86-cmr-bun": {},
  "x86-docker-node26": {},
  "x86-docker-bun": {},
  "x86-zip-node26": { NODE_OPTIONS: "--import=remix/node-tsx" },
  "x86-zip-bun": {},
};

const aws = (...args) => execFileSync(AWS, [...args, "--region", REGION], { env, encoding: "utf8", maxBuffer: 1 << 26 });

function invoke(fn, tag) {
  const outFile = join(OUT, `${fn}-${tag}.out`);
  const t0 = process.hrtime.bigint();
  const res = JSON.parse(aws("lambda", "invoke", "--function-name", fn, "--cli-binary-format", "raw-in-base64-out",
    "--payload", `file://${EVENT}`, "--log-type", "Tail", "--output", "json", outFile));
  const wallMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const log = Buffer.from(res.LogResult ?? "", "base64").toString();
  const body = JSON.parse(readFileSync(outFile, "utf8"));
  const num = (re) => { const m = log.match(re); return m ? Number(m[1]) : null; };
  const report = log.split("\n").find((l) => l.startsWith("REPORT")) ?? "";
  return {
    statusCode: body.statusCode, functionError: res.FunctionError ?? null, wallMs,
    duration: num(/\tDuration: ([\d.]+) ms/), billed: num(/Billed Duration: ([\d.]+) ms/),
    init: num(/Init Duration: ([\d.]+) ms/), restore: num(/Restore Duration: ([\d.]+) ms/),
    maxMem: num(/Max Memory Used: ([\d.]+) MB/), report: report.trim(),
  };
}

// Partial rows are checkpointed so an interrupted run resumes where it stopped.
const CKPT = join(OUT, "rows.json");
let rows = [];
try { rows = JSON.parse(readFileSync(CKPT, "utf8")); } catch {}
for (const fn of Object.keys(VARIANTS)) {
  aws("lambda", "update-function-configuration", "--function-name", fn, "--memory-size", String(MEM), "--output", "json");
  aws("lambda", "wait", "function-updated-v2", "--function-name", fn);
}
for (let i = 1; i <= N; i++) {
  for (const [fn, extra] of Object.entries(VARIANTS)) {
    if (rows.some((r) => r.variant === fn && r.iteration === i)) continue;
    const nonce = `${Date.now()}-${i}`;
    aws("lambda", "update-function-configuration", "--function-name", fn,
      "--environment", JSON.stringify({ Variables: { ...extra, BENCH_NONCE: nonce } }), "--output", "json");
    aws("lambda", "wait", "function-updated-v2", "--function-name", fn);
    const cold = invoke(fn, "cold");
    const warm = invoke(fn, "warm");
    const row = { variant: fn, iteration: i, nonce, cold, warm,
      coldTotalMs: cold.init != null && cold.duration != null ? cold.init + cold.duration : null };
    rows.push(row);
    writeFileSync(CKPT, JSON.stringify(rows));
    console.log(`${i}/${N} ${fn} init=${cold.init} dur=${cold.duration} warm=${warm.duration} wall=${cold.wallMs.toFixed(0)} status=${cold.statusCode}`);
  }
}

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); const k = (s.length - 1) * p; const f = Math.floor(k); return s[f] + (s[Math.min(f + 1, s.length - 1)] - s[f]) * (k - f); };
const stats = (a) => a.length ? { n: a.length, min: Math.min(...a), median: q(a, .5), p90: q(a, .9), max: Math.max(...a) } : null;
const summary = {};
for (const fn of Object.keys(VARIANTS)) {
  const r = rows.filter((x) => x.variant === fn);
  const pick = (rs, f) => rs.map(f).filter((v) => v != null);
  const rest = r.filter((x) => x.iteration > 1);
  summary[fn] = {
    all: {
      init: stats(pick(r, (x) => x.cold.init)), coldDuration: stats(pick(r, (x) => x.cold.duration)),
      coldTotal: stats(pick(r, (x) => x.coldTotalMs)), coldBilled: stats(pick(r, (x) => x.cold.billed)),
      wallCold: stats(pick(r, (x) => x.cold.wallMs)), warmDuration: stats(pick(r, (x) => x.warm.duration)),
      warmBilled: stats(pick(r, (x) => x.warm.billed)), maxMem: stats(pick(r, (x) => x.cold.maxMem)),
    },
    excludingIteration1: {
      init: stats(pick(rest, (x) => x.cold.init)), coldTotal: stats(pick(rest, (x) => x.coldTotalMs)),
      wallCold: stats(pick(rest, (x) => x.cold.wallMs)),
    },
    iteration1: r[0] ? { init: r[0].cold.init, coldTotal: r[0].coldTotalMs, wallMs: r[0].cold.wallMs } : null,
  };
}

mkdirSync(join(ROOT, "results/x86_64"), { recursive: true });
writeFileSync(join(ROOT, `results/x86_64/coldstarts-${MEM}.json`), JSON.stringify({
  region: REGION, memoryMb: MEM, architecture: "x86_64", iterations: N, date: new Date().toISOString(),
  method: "update-function-configuration BENCH_NONCE, wait function-updated-v2, invoke cold, invoke warm; variants interleaved",
  summary, rows }, null, 2) + "\n");
const csv = ["variant,iteration,init_ms,cold_duration_ms,cold_total_ms,cold_billed_ms,cold_wall_ms,warm_duration_ms,warm_billed_ms,max_mem_mb"];
for (const r of rows) csv.push([r.variant, r.iteration, r.cold.init, r.cold.duration, r.coldTotalMs, r.cold.billed, r.cold.wallMs.toFixed(1), r.warm.duration, r.warm.billed, r.cold.maxMem].join(","));
writeFileSync(join(ROOT, `results/x86_64/coldstarts-${MEM}.csv`), csv.join("\n") + "\n");
console.log(`wrote results/x86_64/coldstarts-${MEM}.json and .csv`);
