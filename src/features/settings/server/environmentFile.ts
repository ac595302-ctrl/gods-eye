import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Environment persistence has one feature owner; mutation guards stay at callers. */
export function createEnvironmentFileStore(input:{directory():string;allowedKeys:Iterable<string>;environment?:NodeJS.ProcessEnv}){
  const allowed=new Set(input.allowedKeys);
  const environment=input.environment || process.env;
const quoteEnvValue = (value: string) => JSON.stringify(value);

function readLocalEnvFile() {
  const envPath = path.join(input.directory(), ".env.local");
  if (!fs.existsSync(envPath)) return { envPath, lines: [] as string[] };
  return { envPath, lines: fs.readFileSync(envPath, "utf8").split(/\r?\n/) };
}

function writeLocalEnvValues(updates: Record<string, string>, extraAllowedKeys: readonly string[] = []) {
  const { envPath, lines } = readLocalEnvFile();
  const nextLines = [...lines];
  const existingLineByKey = new Map<string, number>();
  const allowedKeys = new Set([...allowed, ...extraAllowedKeys]);

  nextLines.forEach((line, index) => {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=/);
    if (match) existingLineByKey.set(match[1], index);
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!allowedKeys.has(key)) continue;

    const line = `${key}=${quoteEnvValue(value)}`;
    const existingIndex = existingLineByKey.get(key);
    if (existingIndex === undefined) {
      nextLines.push(line);
    } else {
      nextLines[existingIndex] = line;
    }
  }

  const serialized = `${nextLines.filter((line, index, arr) => line !== "" || index < arr.length - 1).join("\n")}\n`;
  const temporaryPath = `${envPath}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`;
  let descriptor: number | null = null;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", 0o600);
    fs.writeFileSync(descriptor, serialized, { encoding: "utf8" });
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = null;
    fs.renameSync(temporaryPath, envPath);
    fs.chmodSync(envPath, 0o600);
    Object.entries(updates).forEach(([key, value]) => {
      if (allowedKeys.has(key)) environment[key] = value;
    });
  } catch (error) {
    if (descriptor !== null) fs.closeSync(descriptor);
    try { fs.unlinkSync(temporaryPath); } catch { /* no partial secret file remains */ }
    throw error;
  }
}
  return {writeLocalEnvValues};
}
