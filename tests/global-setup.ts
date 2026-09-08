import { execSync } from "node:child_process";

/** Tests run against their own SQLite file so the dev database is never touched. */
export default function setup() {
  process.env.DATABASE_URL = "file:./test.db";
  execSync("npx prisma db push --force-reset --skip-generate", {
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: "file:./test.db" },
  });
}
