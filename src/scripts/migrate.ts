import { migrate } from "@/lib/migrate";
import { closePool } from "@/lib/db";

const applied = await migrate();
console.log(applied.length ? `Applied migrations: ${applied.join(", ")}` : "Database schema up to date");
await closePool();
