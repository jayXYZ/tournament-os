import type { Doc } from "../_generated/dataModel";
import type { RegistrationAnswers } from "../registrationValues";
import { userError } from "./errors";

export type CsvRecord = {
  line: number;
  name: string;
  email: string;
  error?: string;
  answers?: RegistrationAnswers;
};

type Fields = Doc<"tournaments">["registrationFields"];
type Column = "publisher_id" | "eligibility";

// Keep F18 identity columns fixed. Only the two known qualifier headers
// can follow them. An imported file can never choose who sees its data.
function mapHeader(cells: string[], fields: Fields) {
  const [name, email, ...extra] = cells.map((cell) => cell.toLowerCase());
  if (name !== "name" || email !== "email" || (!fields && extra.length))
    throw userError(
      fields
        ? "Start the file with name,email and use the event template."
        : "Use exactly two columns with the header name,email.",
    );
  const columns: Column[] = [];
  for (const column of extra) {
    if (column !== "publisher_id" && column !== "eligibility")
      throw userError(
        "Use only the columns in the event template. Sharing cannot be imported.",
      );
    if (columns.includes(column)) throw userError("Use each column only once.");
    const mode =
      column === "publisher_id" ? fields?.publisher : fields?.eligibility;
    if (!mode || mode === "off")
      throw userError("Remove the field this event does not collect.");
    columns.push(column);
  }
  return columns;
}

// Keep physical line numbers even for quoted newlines. Recover at record
// boundaries only: an unmatched opening quote consumes the rest of the file.
export function parseEntrants(csv: string, fields?: Fields) {
  if (new TextEncoder().encode(csv).length > 65536)
    throw userError("Split the CSV into files of at most 64 KiB.");
  const source = csv.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: CsvRecord[] = [];
  let line = 1;
  let columns: Column[] | undefined;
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
        if (cells.length < 5) cells.push(field.trim());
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
    if (!columns) {
      if (error)
        throw userError("Check the header quotes and use the event template.");
      columns = mapHeader(cells, fields);
      continue;
    }
    if (records.length >= 100)
      throw userError("Split the CSV into files of at most 100 entrants.");
    if (cells.length !== columns.length + 2)
      error ??= columns.length
        ? "Match the header columns. Keep commas for blank fields."
        : "Expected two columns. Keep the comma for a blank field.";
    // A bad quote or shifted column can put private text into the name
    // or email slot. Report only the line until its structure is valid.
    if (error) {
      records.push({ line: firstLine, name: "", email: "", error });
      continue;
    }
    const [name, email, ...extra] = cells;
    const answers: RegistrationAnswers = {};
    for (const [index, column] of columns.entries()) {
      const value = extra[index];
      if (!value) continue;
      if (column === "publisher_id") answers.publisherId = value;
      else if (value.toLowerCase() === "yes") answers.eligible = true;
      else
        error =
          "Use yes for confirmed eligibility. Leave blank only if optional.";
    }
    records.push({ line: firstLine, name, email, error, answers });
  }
  if (!columns || !records.length)
    throw userError("Include the header name,email and at least one entrant.");
  return { records, columns };
}
