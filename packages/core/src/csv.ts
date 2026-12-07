/**
 * CSV as RFC 4180 writes it: comma-separated fields, a field in double quotes when it holds a
 * comma, a quote or a line break, and a quote inside one doubled. The web app reads a file's
 * header with it before the upload, and the API reads the whole file with it.
 */

const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff)

// A spreadsheet runs a cell that starts with one of these as a formula.
const FORMULA_PREFIXES = new Set(["=", "+", "-", "@", "\t", "\r"])

/**
 * The rows of a CSV text, each a list of fields. Line endings may be `\n` or `\r\n`, a leading
 * byte order mark is dropped, and blank lines are skipped. Throws on a quoted field that never
 * closes, since every row after it would be read wrong.
 */
export function parseCsv(text: string) {
  const input = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let isQuoted = false
  let index = 0

  function endRow() {
    row.push(field)
    // A blank line reads as one empty field.
    if (row.length > 1 || row[0] !== "") rows.push(row)
    row = []
    field = ""
  }

  while (index < input.length) {
    const character = input[index]

    if (isQuoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"'
        index += 2
        continue
      }
      if (character === '"') isQuoted = false
      else field += character
      index++
      continue
    }

    if (character === '"' && field === "") {
      isQuoted = true
    } else if (character === ",") {
      row.push(field)
      field = ""
    } else if (character === "\n") {
      endRow()
    } else if (character === "\r") {
      if (input[index + 1] === "\n") index++
      endRow()
    } else {
      field += character
    }
    index++
  }

  if (isQuoted) throw new Error("The CSV has a quoted field that never closes.")
  if (field !== "" || row.length > 0) endRow()

  return rows
}

function formatField(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value
}

/**
 * Text for a cell a spreadsheet will open. A value that starts like a formula gets a leading
 * apostrophe, so opening an export never runs what a contact typed into a form.
 */
export function formatCsvText(value: string) {
  return FORMULA_PREFIXES.has(value.charAt(0)) ? `'${value}` : value
}

/**
 * A cell as it was before `formatCsvText`: the apostrophe in front of a formula character is
 * dropped, so a file Chute exported imports back unchanged.
 */
export function parseCsvText(value: string) {
  return value.startsWith("'") && FORMULA_PREFIXES.has(value.charAt(1)) ? value.slice(1) : value
}

/** CSV text from rows of fields, one `\r\n` after each row. */
export function formatCsv(rows: readonly (readonly string[])[]) {
  return rows.map(row => `${row.map(formatField).join(",")}\r\n`).join("")
}
