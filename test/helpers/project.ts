import fs from "fs";
import os from "os";
import path from "path";

/**
 * Throwaway projects for tests that run the CLI's file handling. Each one
 * is a new folder under the system temp directory; removeProjects deletes
 * every folder made since it was last called.
 */

const created: string[] = [];

/** A new empty project folder holding the given files (path -> content). */
export function makeProject(files: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "glotforge-test-"));
  created.push(dir);
  for (const [file, content] of Object.entries(files))
    writeFile(dir, file, content);
  return dir;
}

export function writeFile(dir: string, file: string, content: string): void {
  const full = path.join(dir, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

export function readFile(dir: string, file: string): string {
  return fs.readFileSync(path.join(dir, file), "utf8");
}

export function fileExists(dir: string, file: string): boolean {
  return fs.existsSync(path.join(dir, file));
}

export function removeProjects(): void {
  for (const dir of created.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A project's i18n.config.json, as text. */
export function configFile(config: unknown): Record<string, string> {
  return { "i18n.config.json": JSON.stringify(config, null, 2) };
}
