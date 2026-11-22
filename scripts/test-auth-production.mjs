import { spawn } from "node:child_process";

const child = spawn(process.execPath, ["--import", "tsx", "--test", "src/lib/auth/auth.test.ts", "src/lib/auth/form.test.ts", "src/lib/auth/otp.test.ts"], {
  env: { ...process.env, NODE_ENV: "production" },
  stdio: "inherit",
  windowsHide: true,
});
child.on("error", () => { console.error("Could not start production authentication tests."); process.exitCode = 1; });
child.on("exit", (code) => { process.exitCode = code ?? 1; });
