import assert from "node:assert/strict";
import test from "node:test";
import { productionCandidates, reconcileProductionEnvironment } from "./vercel-production-env";
import { runtimeKeys } from "./production-runtime-check";
const link = { projectId: "prj_synthetic", orgId: "team_synthetic", projectName: "commercehub" };
const host = "ep-offline-production.c-3.ap-southeast-1.aws.neon.tech";
const operator: NodeJS.ProcessEnv = { NODE_ENV: "production", DATABASE_URL: `postgresql://commercehub_app_runtime:synthetic-private@${host}/commercehub_production?sslmode=verify-full`, COMMERCEHUB_PRODUCTION_DATABASE_HOST: host, BETTER_AUTH_SECRET: "synthetic-preserved-auth-secret-1234567890" };
const smtp = { EMAIL_TRANSPORT: "smtp", EMAIL_FROM: "synthetic@gmail.com", SMTP_HOST: "smtp.gmail.com", SMTP_PORT: "587", SMTP_USER: "synthetic@gmail.com", SMTP_PASSWORD: "abcdefghijklmnop" };
type Entry = { id: string; key: string; target: string[]; gitBranch?: string; type: string; value?: string };
function mock(initial: Entry[], wrongTeam = false) {
  const entries = [...initial], calls: Array<{ path: string; method: string; body?: unknown }> = [];
  const api = async (path: string, method: "GET" | "POST" = "GET", body?: unknown) => {
    calls.push({ path, method, body });
    assert(path.includes("teamId=team_synthetic"));
    if (!path.includes("/env")) return { id: link.projectId, name: link.projectName, accountId: wrongTeam ? "team_wrong" : link.orgId, nodeVersion: "22.x" };
    if (method === "POST") {
      const data = body as Omit<Entry, "id">;
      assert(path.includes("upsert=false"));
      assert.deepEqual(data.target, ["production"]);
      assert.equal(data.gitBranch, undefined);
      assert(!entries.some(e => e.key === data.key && e.target.includes("production")));
      entries.push({ id: String(entries.length), ...data });
      return {};
    }
    assert(path.includes("decrypt=false"));
    return { envs: entries };
  };
  return { entries, calls, api };
}
test("verified sources are allowlisted; missing runtime secrets never fall back to developer dotenv", () => {
  const source = productionCandidates({ NODE_ENV: "development" }, { ...smtp, DATABASE_URL: "developer-private", BETTER_AUTH_SECRET: "developer-private" });
  assert.equal(source.candidates.has("DATABASE_URL"), false);
  assert.equal(source.candidates.has("BETTER_AUTH_SECRET"), false);
  assert.equal(source.candidates.size, 10);
  const complete = productionCandidates(operator, smtp);
  assert.equal(complete.candidates.size, 13);
  assert.equal(complete.candidates.get("NEXT_PUBLIC_COMMERCEHUB_PAYMENTS_ENABLED")?.type, "plain");
  assert.equal(complete.candidates.get("SMTP_PASSWORD")?.type, "sensitive");
  assert.equal(complete.candidates.get("DATABASE_URL")?.type, "sensitive");
});
test("inspection makes no writes and redacts all candidate and existing values", async () => {
  const f = mock([{ id: "existing", key: "COMMERCEHUB_PAYMENTS_ENABLED", target: ["production"], type: "sensitive", value: "existing-private" }]);
  const result = await reconcileProductionEnvironment(link, f.api, productionCandidates(operator, smtp).candidates);
  assert(f.calls.every(c => c.method === "GET"));
  assert.equal(result.report.find(e => e.key === "COMMERCEHUB_PAYMENTS_ENABLED")?.status, "PRESERVED_SECRET_VALUE_UNREADABLE");
  for (const privateValue of ["synthetic-private", "existing-private", host, smtp.SMTP_PASSWORD, smtp.SMTP_USER]) assert(!JSON.stringify(result).includes(privateValue));
});
test("apply creates only missing Production keys and preserves existing Secret records exactly", async () => {
  const old = { id: "existing", key: "COMMERCEHUB_PAYMENTS_ENABLED", target: ["production"], type: "sensitive", value: "existing-private" };
  const f = mock([old]);
  const result = await reconcileProductionEnvironment(link, f.api, productionCandidates(operator, smtp).candidates, true);
  assert.equal(f.calls.filter(c => c.method === "POST").length, 12);
  assert.deepEqual(f.entries[0], old);
  assert.equal(result.allRequiredProductionKeysPresent, true);
  assert.equal(f.entries.length, runtimeKeys.length);
});
test("team mismatch stops before writes and ambiguous existing scopes are preserved for review", async () => {
  const source = productionCandidates(operator, smtp).candidates;
  const wrong = mock([], true);
  await assert.rejects(reconcileProductionEnvironment(link, wrong.api, source, true));
  assert(wrong.calls.every(c => c.method === "GET"));
  const f = mock([{ id: "mixed", key: "COMMERCEHUB_PAYMENTS_ENABLED", target: ["production", "preview"], type: "sensitive" }]);
  const result = await reconcileProductionEnvironment(link, f.api, source, true);
  assert.equal(result.allRequiredProductionKeysPresent, false);
  assert.equal(result.report.find(e => e.key === "COMMERCEHUB_PAYMENTS_ENABLED")?.status, "EXISTING_SCOPE_REVIEW_REQUIRED");
  assert.equal(f.entries[0].target.length, 2);
});
test("concurrent duplicate creation is refreshed and preserved, never overwritten", async () => {
  const f = mock([]);
  let raced = false;
  const api: typeof f.api = async (path, method, body) => {
    if (method === "POST" && !raced) {
      raced = true;
      f.entries.push({ id: "dashboard", key: (body as Entry).key, target: ["production"], type: "sensitive", value: "race-private" });
      throw Error("private API failure must not leak");
    }
    return f.api(path, method, body);
  };
  const result = await reconcileProductionEnvironment(link, api, productionCandidates(operator, smtp).candidates, true);
  assert.equal(result.report[0].status, "CONCURRENT_EXISTING_PRESERVED");
  assert.equal(f.entries[0].value, "race-private");
  assert(!JSON.stringify(result).includes("race-private"));
});
