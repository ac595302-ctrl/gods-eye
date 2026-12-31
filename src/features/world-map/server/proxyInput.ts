// BEGIN PRESERVED MAP CSV HELPERS
const splitCsvLine = (line: string) => {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];
    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      i += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  fields.push(current.trim());
  return fields;
};

const parseCsvRecords = (csv: string) => {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const headers = splitCsvLine(lines[0]).map((header) => header.trim());
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    return headers.reduce<Record<string, string>>((record, header, index) => {
      record[header] = values[index] || "";
      return record;
    }, {});
  });
};

// END PRESERVED MAP CSV HELPERS
// BEGIN PRESERVED MAP PROXY PATH
function sanitizeProxyPath(rawPath: string) {
  const normalized = rawPath.replace(/^\/+/, "");
  if (
    normalized.includes("..") ||
    normalized.includes("\\") ||
    /^[a-z][a-z0-9+.-]*:/i.test(normalized)
  ) {
    throw new Error("Invalid proxy path");
  }
  return normalized;
}

// END PRESERVED MAP PROXY PATH
export { splitCsvLine, parseCsvRecords, sanitizeProxyPath };
