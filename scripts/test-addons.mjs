#!/usr/bin/env node
// Testa se os addons de config/nuvio-config.json respondem e quantos links dublados trazem.
// Uso: node scripts/test-addons.mjs [--public-dns]
//   --public-dns  resolve nomes pelo 8.8.8.8/1.1.1.1 (simula a TV com DNS manual)
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import { fileURLToPath } from "node:url";
import { Agent, fetch } from "undici";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(fs.readFileSync(path.join(root, "config", "nuvio-config.json"), "utf8"));

let dispatcher;
if (process.argv.includes("--public-dns")) {
  const resolver = new dns.Resolver();
  resolver.setServers(["8.8.8.8", "1.1.1.1"]);
  dispatcher = new Agent({
    connect: {
      lookup: (host, opts, cb) =>
        resolver.resolve4(host, (err, addrs) =>
          err ? cb(err) : opts && opts.all ? cb(null, addrs.map((a) => ({ address: a, family: 4 }))) : cb(null, addrs[0], 4)),
    },
  });
}

const samples = [
  ["movie", "tt22022452", "Divertida Mente 2"],
  ["movie", "tt1375666", "A Origem"],
  ["series", "tt0903747:1:1", "Breaking Bad S1E1"],
  ["series", "tt4574334:4:1", "Stranger Things S4E1"],
  ["series", "tt2560140:1:1", "Ataque dos Titãs S1E1"],
];
const dubRe = /dublad|dual|nacional|pt-?br|portugu|🇧🇷/i;
const base = (u) => u.replace(/\/manifest\.json$/, "").replace(/\/+$/, "");

async function get(url, ms) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { dispatcher, signal: AbortSignal.timeout(ms), headers: { "User-Agent": "Mozilla/5.0" } });
    return { status: r.status, json: await r.json().catch(() => null), ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, error: e.cause?.code || e.message, ms: Date.now() - t0 };
  }
}

for (const addon of config.addons) {
  const m = await get(`${base(addon.url)}/manifest.json`, 20000);
  console.log(`\n== ${addon.name}: ${m.json?.id ? `OK v${m.json.version}` : `FALHOU (${m.error || m.status})`}`);
  const hasStreams = (m.json?.resources || []).some((r) => (typeof r === "string" ? r : r.name) === "stream");
  if (!m.json || !hasStreams) continue;
  for (const [type, id, label] of samples) {
    const r = await get(`${base(addon.url)}/stream/${type}/${encodeURIComponent(id)}.json`, 40000);
    const streams = r.json?.streams || [];
    const dub = streams.filter((s) => dubRe.test(`${s.name || ""} ${s.title || ""} ${s.description || ""}`)).length;
    console.log(`  ${label.padEnd(24)} links=${String(streams.length).padStart(3)} dublados=${String(dub).padStart(3)} (${r.ms} ms)${r.error ? " " + r.error : ""}`);
  }
}
