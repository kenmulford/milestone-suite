import { readConfig } from "./config";

export function outputPath(file: string, name: string): string {
  return `${readConfig(file).outputDir}/${name}`;
}
