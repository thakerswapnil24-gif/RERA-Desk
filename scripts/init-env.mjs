// Creates .env with a fresh encryption key if it does not exist yet.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

if (existsSync(".env")) {
  console.log(".env already exists - leaving it unchanged.");
} else {
  const template = readFileSync(".env.example", "utf8");
  const key = randomBytes(32).toString("base64");
  writeFileSync(".env", template.replace("PII_ENCRYPTION_KEY=", `PII_ENCRYPTION_KEY=${key}`));
  console.log("Created .env with a new PII encryption key.");
}
