/** Fixed diagnostic labels only. Never return raw subprocess messages or connection details. */
export function migrationFailureCategory(output: string, spawnCode?: string) {
  if (spawnCode === "ENOENT") return "LAUNCHER_NOT_FOUND";
  if (spawnCode === "EACCES" || spawnCode === "EPERM") return "LAUNCHER_PERMISSION";
  if (spawnCode === "ETIMEDOUT") return "LAUNCHER_TIMEOUT";
  if (/Cannot find module|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test(output)) return "MODULE_RESOLUTION";
  if (/ERR_REQUIRE_ESM|ERR_UNKNOWN_FILE_EXTENSION/.test(output)) return "MODULE_FORMAT";
  if (/Failed to load config|ConfigLoadError|ConfigFileSyntaxError/.test(output)) return "CONFIG_LOAD";
  if (/\bP1000\b/.test(output)) return "DATABASE_AUTHENTICATION";
  if (/\bP1001\b|\bP1002\b/.test(output)) return "DATABASE_CONNECTION";
  if (/\bP1010\b|permission denied/i.test(output)) return "DATABASE_PERMISSION";
  if (/\bP1011\b|certificate|TLS|SSL/.test(output)) return "DATABASE_TLS";
  if (/\bP3\d{3}\b/.test(output)) return "MIGRATION_ENGINE";
  return "UNCLASSIFIED";
}
export function redactMigrationLog(output: string, connectionString: string) {
  const url = new URL(connectionString);
  let log = output;
  for (const secret of [connectionString, url.password, decodeURIComponent(url.password), url.hostname, url.username])
    if (secret) log = log.split(secret).join("[REDACTED]");
  return log.replace(/(?:postgres(?:ql)?|https?):\/\/[^\s"']+/gi,"[URL_REDACTED]")
    .replace(/\b(password|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi,"$1=[REDACTED]");
}
export class DemoMigrationFailure extends Error {
  constructor(readonly category: ReturnType<typeof migrationFailureCategory>, readonly exitCode: number | null) {
    super("Prisma migration failed; preserve evidence and investigate before retrying.");
  }
}
