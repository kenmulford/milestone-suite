import { readFileSync } from "node:fs";

export interface BuildConfig {
  outputDir: string;
}

export function readConfig(file: string): BuildConfig {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  return { outputDir: raw.outputDir ?? "dist" };
}
