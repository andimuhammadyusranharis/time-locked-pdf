// Runs `prisma db push` during `npm run build` whenever a PostgreSQL DATABASE_URL is configured.
// On Vercel without DATABASE_URL, exits with an actionable setup message.
import { spawnSync } from "node:child_process";

try {
  process.loadEnvFile?.(".env");
} catch {}

const url = (process.env.DATABASE_URL ?? "").trim();

if (/^postgres(ql)?:\/\//i.test(url)) {
  console.log("[build] Syncing Prisma PostgreSQL schema (prisma db push)...");
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const res = spawnSync(npx, ["prisma", "db", "push", "--skip-generate"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
} else if (process.env.VERCEL === "1") {
  console.error(
    "\n[build] ERROR: DATABASE_URL must be a PostgreSQL URL (postgresql://...).\n" +
      "In your Vercel project, open the Storage tab -> Create Database -> Neon Postgres -> Connect, then redeploy.\n",
  );
  process.exit(1);
} else {
  console.log("[build] Skipping `prisma db push` (no PostgreSQL DATABASE_URL configured in local environment).");
}
