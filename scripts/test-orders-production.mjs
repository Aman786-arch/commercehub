import { spawn } from "node:child_process";
const child = spawn(process.execPath, ["--import", "tsx", "--test", "src/lib/orders/orders.test.ts"], { env: { ...process.env, NODE_ENV: "production" }, stdio: "inherit", windowsHide: true });
child.on("error", () => { console.error("Could not start production order tests."); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
