#!/usr/bin/env node
// Instala/atualiza o Nuvio numa TV Samsung e aplica a configuração de config/nuvio-config.json.
// Uso: node scripts/setup-samsung.mjs --ip <IP da TV> [--skip-install] [--include-optional] [--replace]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const usage = `Uso: node scripts/setup-samsung.mjs --ip <IP da TV> [opções]

  --ip <endereço>       IP da TV Samsung (obrigatório)
  --skip-install        Não instala/atualiza o Nuvio, só aplica a configuração
  --include-optional    Inclui os addons marcados como "optional" (ex.: adulto)
  --replace             Remove da TV os addons que não estão na configuração
  -h, --help            Mostra esta ajuda`;

const { values } = parseArgs({
  options: {
    ip: { type: "string" },
    "skip-install": { type: "boolean" },
    "include-optional": { type: "boolean" },
    replace: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
});
if (values.help) { console.log(usage); process.exit(0); }
if (!values.ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(values.ip)) { console.error(`Informe o IP da TV.\n\n${usage}`); process.exit(1); }
if (Number(process.versions.node.split(".")[0]) < 22) { console.error("Precisa do Node.js 22 ou mais novo."); process.exit(1); }

let installerDir;
try {
  installerDir = path.dirname(require.resolve("nuvio-tv-installer/package.json"));
} catch {
  console.error('Rode "npm install" nesta pasta antes (baixa o instalador oficial do Nuvio).');
  process.exit(1);
}

const config = JSON.parse(fs.readFileSync(path.join(root, "config", "nuvio-config.json"), "utf8"));
config.includeOptional = !!values["include-optional"];
config.replace = !!values.replace;

// 1) Instala ou atualiza com o instalador oficial (assina o WGT com o certificado Samsung desta TV).
if (!values["skip-install"]) {
  console.log(`\n== Instalando/atualizando o Nuvio em ${values.ip}`);
  const r = spawnSync(process.execPath, [path.join(installerDir, "src", "cli.js"), "samsung", "update", "--ip", values.ip], { stdio: "inherit" });
  if (r.status !== 0) { console.error("A instalação falhou. Veja as mensagens acima."); process.exit(1); }
}

// 2) Abre o Nuvio em modo debug (mesma rotina do instalador oficial) para obter o inspetor da TV.
function loadInstaller() {
  const Module = require("node:module");
  const mainPath = path.join(installerDir, "src", "main.js");
  const source = fs.readFileSync(mainPath, "utf8") +
    "\nmodule.exports.startSamsungLogCapture = typeof startSamsungLogCapture === 'function' ? startSamsungLogCapture : undefined;" +
    "\nmodule.exports.connectSamsungTransport = typeof connectSamsungTransport === 'function' ? connectSamsungTransport : undefined;" +
    "\nmodule.exports.runSamsungShell = typeof runSamsungShell === 'function' ? runSamsungShell : undefined;" +
    "\nmodule.exports.closeSamsungTransport = typeof closeSamsungTransport === 'function' ? closeSamsungTransport : undefined;\n";
  const mod = new Module(mainPath);
  mod.filename = mainPath;
  mod.paths = Module._nodeModulePaths(path.dirname(mainPath));
  mod._compile(source, mainPath);
  if (typeof mod.exports.startSamsungLogCapture !== "function") throw new Error("Esta versão do instalador não tem o modo debug; atualize o repositório.");
  return mod.exports;
}

const event = { sender: { send: (_channel, p) => { if (p.type !== "command") console.log(`[${p.type || "info"}] ${p.text || ""}`); } } };
console.log("\n== Abrindo o Nuvio em modo debug");
const installer = loadInstaller();

// O comando "debug" trava se o Nuvio já estiver aberto em modo debug; fechar antes resolve.
async function closeNuvio() {
  if (!installer.connectSamsungTransport || !installer.runSamsungShell) return;
  try {
    const transport = await installer.connectSamsungTransport(event, values.ip);
    try {
      await installer.runSamsungShell(event, transport, ["0", "was_kill", "NuvioTV001"], { timeoutMs: 15000 });
    } finally {
      installer.closeSamsungTransport?.(transport);
    }
    await new Promise((r) => setTimeout(r, 2000));
  } catch {}
}

let wsUrl;
for (let attempt = 1; attempt <= 3 && !wsUrl; attempt++) {
  try {
    await closeNuvio();
    ({ wsUrl } = await installer.startSamsungLogCapture(event, values.ip));
  } catch (e) {
    console.log(`Tentativa ${attempt} de abrir o modo debug falhou: ${e.message}`);
    if (attempt === 3) {
      console.error("Não deu para abrir o Nuvio em modo debug. Ligue a TV (fora do standby), confira se o Host PC IP no Developer Mode é o IP deste computador e tente de novo.");
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}

function cdpEvaluate(url, expression, timeoutMs = 150000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error("Tempo esgotado esperando a TV.")); }, timeoutMs);
    ws.addEventListener("open", () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })));
    ws.addEventListener("message", (msg) => {
      const data = JSON.parse(msg.data);
      if (data.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      const r = data.result || {};
      if (r.exceptionDetails) reject(new Error(JSON.stringify(r.exceptionDetails).slice(0, 800)));
      else resolve(r.result ? r.result.value : undefined);
    });
    ws.addEventListener("error", (e) => { clearTimeout(timer); reject(new Error(`Falha no inspetor da TV: ${e.message || "erro"}`)); });
  });
}

// 3) Espera o app carregar e aplica a configuração por dentro do app.
console.log("\n== Aplicando addons e idioma PT-BR");
const applySource = fs.readFileSync(path.join(root, "scripts", "apply-in-app.js"), "utf8");
const expression = `(async () => {
  // Apps em segundo plano no Tizen ficam pausados (timers e rede param): checar antes de qualquer await.
  if (document.hidden) return JSON.stringify({ aborted: "O Nuvio não está na tela da TV (TV em standby ou em outro app). Ligue a TV, deixe o Nuvio aberto e rode de novo." });
  const g = typeof globalThis !== "undefined" ? globalThis : window;
  for (let i = 0; i < 60 && !(g.__NUVIO_ENV__ && document.readyState === "complete"); i++) await new Promise((r) => setTimeout(r, 500));
  await new Promise((r) => setTimeout(r, 4000));
  ${applySource}
  return nuvioApplyConfig(${JSON.stringify(config)});
})()`;

let result;
for (let attempt = 1; attempt <= 3; attempt++) {
  try { result = await cdpEvaluate(wsUrl, expression); break; } catch (e) {
    if (attempt === 3) { console.error(e.message); process.exit(1); }
    await new Promise((r) => setTimeout(r, 4000));
  }
}
const parsed = JSON.parse(result);
if (parsed.aborted) { console.error(`Nada foi alterado: ${parsed.aborted}`); process.exit(1); }
console.log(`Conta Nuvio conectada: ${parsed.signedIn ? "sim (sincronizado com a conta)" : "não (salvo só nesta TV)"}`);
console.log("Addons na TV, em ordem:");
parsed.addons.forEach((u, i) => console.log(`  ${i + 1}. ${u}`));
console.log(`TMDB: ${parsed.tmdb.enabled ? "ligado" : "desligado"}, idioma ${parsed.tmdb.language}`);
parsed.warnings.forEach((w) => console.log(`Aviso: ${w}`));
console.log("\nPronto. O app reinicia sozinho na TV.");
process.exit(0);
