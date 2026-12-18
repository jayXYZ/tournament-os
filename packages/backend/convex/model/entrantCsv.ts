import { userError } from "./errors";

export type CsvRecord = {
  line: number;
  name: string;
  email: string;
  error?: string;
};

// Keep physical line numbers even for quoted newlines. Recover at record
// boundaries only: an unmatched opening quote consumes the rest of the file.
export function parseEntrants(csv: string) {
  if (new TextEncoder().encode(csv).length > 65536)
    throw userError("Split the CSV into files of at most 64 KiB.");
  const source = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: CsvRecord[] = [];
  let line = 1,
    header = false;
  let i = 0;
  while (i < source.length) {
    const start = i;
    const firstLine = line;
    let error: string | undefined;
    const cells: string[] = [];
    let field = "";
    let state: "plain" | "quoted" | "closed" = "plain";
    while (true) {
      const ch = source[i++];
      if (ch === "\n") line++;
      if (ch === undefined && state === "quoted")
        error = "Unclosed quoted field.";
      if (
        ch === undefined ||
        (state !== "quoted" && (ch === "," || ch === "\n"))
      ) {
        if (cells.length < 3) cells.push(field.trim());
        if (ch !== ",") break;
        field = "";
        state = "plain";
      } else if (state === "quoted") {
        if (ch !== '"') field += ch;
        else if (source[i] === '"') {
          field += '"';
          i++;
        } else state = "closed";
      } else if (ch === '"' && !field && state === "plain") state = "quoted";
      else {
        if (ch === '"' || state === "closed")
          error = "Unexpected quote or text after a closing quote.";
        field += ch;
      }
    }
    if (!source.slice(start, i).trim()) continue;
    const [name, email = ""] = cells;
    if (!header) {
      if (
        error ||
        cells.length !== 2 ||
        name.toLowerCase() !== "name" ||
        email.toLowerCase() !== "email"
      )
        throw userError("Use exactly two columns with the header name,email.");
      header = true;
      continue;
    }
    if (records.length >= 100)
      throw userError("Split the CSV into files of at most 100 entrants.");
    if (cells.length !== 2)
      error ??= "Expected two columns. Keep the comma for a blank field.";
    records.push({ line: firstLine, name, email, error });
  }
  if (!records.length)
    throw userError("Include the header name,email and at least one entrant.");
  return records;
}
