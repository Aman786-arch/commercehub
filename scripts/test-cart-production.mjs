import { spawn } from "node:child_process";
const child = spawn(process.execPath, ["--import", "tsx", "--test", "src/lib/cart/cart.test.ts"], { env: { ...process.env, NODE_ENV: "production" }, stdio: "inherit", windowsHide: true });
child.on("error", () => { console.error("Could not start production cart tests."); process.exitCode = 1; });
child.on("exit", code => { process.exitCode = code ?? 1; });
