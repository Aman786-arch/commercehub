// Explicit operator command. Never a build hook, deployment or secret exporter.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { prepareRuntimeEnvironment, runtimeKeys, smtpKeys } from "./production-runtime-check";
import { assertVercelEnvironment, PRODUCTION_ORIGIN } from "../src/lib/deployment-policy";
import { authEnvironment } from "../src/lib/auth/policy";
import { createVerificationEmailTransport } from "../src/lib/auth/email";

export const approvedConfig: Record<string, string> = {
  COMMERCEHUB_CATALOG_APPROVAL: "inr-portfolio-v1",
  COMMERCEHUB_PAYMENTS_ENABLED: "false",
  NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED: "false",
  BETTER_AUTH_URL: PRODUCTION_ORIGIN,
  EMAIL_TRANSPORT: "smtp", SMTP_HOST: "smtp.gmail.com",
};
type Candidate = { value: string; type: "plain" | "sensitive" };
type Link = { projectId: string; orgId: string; projectName: string };
type Entry = { id: string; key: string; target?: string[]; gitBranch?: string | null; customEnvironmentIds?: string[]; type?: string; value?: string };
type Api = (path: string, method?: "GET" | "POST", body?: unknown) => Promise<unknown>;
const privateKeys = new Set(["DATABASE_URL", "BETTER_AUTH_SECRET", "EMAIL_FROM", "SMTP_USER", "SMTP_PASSWORD"]);
const productionOnly = (entry: Entry) => entry.target?.length === 1 && entry.target[0] === "production" && !entry.gitBranch && !entry.customEnvironmentIds?.length;

export function productionCandidates(operator: NodeJS.ProcessEnv, localSmtp: Record<string, string | undefined>) {
  const env = prepareRuntimeEnvironment({ ...operator, ...approvedConfig }, localSmtp);
  const candidates = new Map<string, Candidate>();
  const sourceIssues: Record<string, string> = {};
  const add = (key: string) => { if (env[key]) candidates.set(key, { value: env[key]!, type: privateKeys.has(key) ? "sensitive" : "plain" }); };
  Object.keys(approvedConfig).forEach(add);
  try { assertVercelEnvironment(env); add("DATABASE_URL"); add("COMMERCEHUB_PRODUCTION_DATABASE_HOST"); }
  catch { for (const key of ["DATABASE_URL", "COMMERCEHUB_PRODUCTION_DATABASE_HOST"]) sourceIssues[key] = env[key] ? "RUNTIME_TARGET_VALIDATION_REQUIRED" : "MISSING_IN_OPERATOR_SHELL"; }
  try { authEnvironment(env); add("BETTER_AUTH_SECRET"); }
  catch { sourceIssues.BETTER_AUTH_SECRET = env.BETTER_AUTH_SECRET ? "AUTH_SECRET_VALIDATION_REQUIRED" : "MISSING_IN_OPERATOR_SHELL"; }
  try {
    createVerificationEmailTransport(env, "unused", () => ({ sendMail: async () => { throw new Error("No email is sent by configuration tooling"); } }));
    smtpKeys.forEach(add);
  } catch { for (const key of smtpKeys) if (!Object.hasOwn(approvedConfig, key)) sourceIssues[key] = "SMTP_CONFIGURATION_VALIDATION_REQUIRED"; }
  return { candidates, sourceIssues };
}

export async function reconcileProductionEnvironment(link: Link, api: Api, candidates: Map<string, Candidate>, apply = false) {
  assert.equal(link.projectName, "commercehub");
  assert(/^prj_\w+$/.test(link.projectId) && /^team_\w+$/.test(link.orgId));
  const scoped = (path: string) => `${path}${path.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(link.orgId)}`;
  const project = await api(scoped(`/v9/projects/${link.projectId}`)) as { id: string; name: string; accountId: string; nodeVersion: string };
  assert(project.id === link.projectId && project.name === link.projectName && project.accountId === link.orgId, "Project/team identity mismatch");
  const list = async () => {
    const result = await api(scoped(`/v10/projects/${link.projectId}/env?decrypt=false`)) as { envs: Entry[] };
    assert(Array.isArray(result.envs), "Environment metadata unavailable");
    return result.envs;
  };
  let entries = await list();
  const report: Array<{ key: string; status: string }> = [];
  for (const key of runtimeKeys) {
    const matching = entries.filter(e => e.key === key && e.target?.includes("production"));
    if (matching.length) {
      const entry = matching[0];
      const status = matching.length !== 1 || !productionOnly(entry) ? "EXISTING_SCOPE_REVIEW_REQUIRED"
        : entry.type === "sensitive" || entry.type === "secret" ? "PRESERVED_SECRET_VALUE_UNREADABLE"
        : Object.hasOwn(approvedConfig, key) && entry.type === "plain" && entry.value !== approvedConfig[key] ? "EXISTING_VALUE_REVIEW_REQUIRED"
        : "PRESERVED_EXISTING";
      report.push({ key, status });
      continue; // No PATCH, upsert, delete, type change or existing-value replacement.
    }
    const candidate = candidates.get(key);
    if (!candidate) { report.push({ key, status: "MISSING_VERIFIED_SOURCE" }); continue; }
    if (!apply) { report.push({ key, status: "WOULD_CREATE_PRODUCTION_ONLY" }); continue; }
    try {
      await api(scoped(`/v10/projects/${link.projectId}/env?upsert=false`), "POST", { key, value: candidate.value, type: candidate.type, target: ["production"] });
      report.push({ key, status: "CREATED_PRODUCTION_ONLY" });
    } catch {
      // A concurrent dashboard edit may have created it. Refresh and preserve it;
      // never retry as upsert or print a private API response.
      entries = await list();
      const raced = entries.filter(e => e.key === key && e.target?.includes("production"));
      report.push({ key, status: raced.length === 1 && productionOnly(raced[0]) ? "CONCURRENT_EXISTING_PRESERVED" : "CREATE_FAILED_NO_OVERWRITE" });
    }
  }
  entries = await list();
  const required = new Set<string>(runtimeKeys);
  const metadata = entries.filter(e => required.has(e.key)).map(e => ({ key: e.key, type: e.type, target: e.target, gitBranch: e.gitBranch ?? null }));
  const allRequiredProductionKeysPresent = runtimeKeys.every(key => {
    const matches = entries.filter(e => e.key === key && e.target?.includes("production"));
    return matches.length === 1 && productionOnly(matches[0]);
  });
  return { project: project.name, projectIdentityVerified: true, nodeVersion: project.nodeVersion, mode: apply ? "apply-missing" : "inspect",
    allRequiredProductionKeysPresent, report, metadata, existingSecretValuesVerified: false,
    deployed: false, databaseConnected: false, emailSent: false };
}

export function authenticatedApi(cli: string): Api {
  return (path, method = "GET", body) => new Promise((resolve, reject) => {
    const args = [cli, "api", path, "--method", method, "--raw"];
    if (body !== undefined) args.push("--input", "-");
    const child = spawn(process.execPath, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", data => { stdout += data; });
    child.stderr.on("data", () => {}); // Never relay raw API/CLI/provider data.
    child.stdin.on("error", () => reject(new Error("Private request input failed; details suppressed")));
    child.once("error", () => reject(new Error("Authenticated Vercel request failed; details suppressed")));
    child.once("exit", code => {
      if (code !== 0) return reject(new Error("Vercel request failed; private response suppressed"));
      try {
        const response = JSON.parse(stdout);
        if (response?.error) return reject(new Error("Vercel rejected the request; private details suppressed"));
        resolve(response);
      } catch { reject(new Error("Vercel response rejected; private details suppressed")); }
    });
    // Private values travel through stdin only: never command arguments or files.
    child.stdin.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

async function main() {
  const mode = process.argv[2] ?? "--inspect";
  assert(process.argv.length <= 3 && ["--inspect", "--apply-missing"].includes(mode));
  const link: Link = JSON.parse(await readFile(new URL("../.vercel/project.json", import.meta.url), "utf8"));
  let local: Record<string, string | undefined> = {};
  try { local = parseEnv(await readFile(new URL("../.env.local", import.meta.url), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const { candidates, sourceIssues } = productionCandidates(process.env, local);
  assert(process.env.APPDATA, "Authenticated CLI installation unavailable");
  const result = await reconcileProductionEnvironment(link, authenticatedApi(join(process.env.APPDATA, "npm/node_modules/vercel/dist/vc.js")), candidates, mode === "--apply-missing");
  const missingSourceKeys = new Set(result.report.filter(entry => entry.status === "MISSING_VERIFIED_SOURCE").map(entry => entry.key));
  const pendingSourceIssues = Object.fromEntries(Object.entries(sourceIssues).filter(([key]) => missingSourceKeys.has(key)));
  console.log(JSON.stringify({ ...result, sourceIssues: pendingSourceIssues }, null, 2));
  if (!result.allRequiredProductionKeysPresent || result.report.some(e => /REVIEW_REQUIRED|FAILED/.test(e.status))) process.exitCode = 1;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(() => {
  console.error("FAIL: Production environment reconciliation stopped; private details suppressed. No deployment, database operation or existing-value overwrite performed.");
  process.exitCode = 1;
});
