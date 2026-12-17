/** Locating and parsing the result artifacts behind the single-prediction view. */

export type StructureFormat = "pdb" | "mmcif";

export interface ResultFileRef {
  label: string;
  /** Pre-signed download URL. */
  url: string;
  /** S3 object key, used to read the file back through the API. */
  key: string;
  category: string;
}

export interface StructureArtifact extends ResultFileRef {
  format: StructureFormat;
}

/** Row-major N x N predicted aligned error matrix, in Angstroms. */
export interface PaeMatrix {
  size: number;
  values: Float32Array;
  min: number;
  max: number;
  mean: number;
  chainSegments?: ChainSegment[];
}

/**
 * One row/column of the PAE matrix. Boltz scores per token: a residue for protein,
 * RNA and DNA, but one per *atom* for a ligand, so a ligand contributes several
 * tokens that share a chain and seq and differ only by `atom`.
 */
export interface ResidueRef {
  chain: string;
  seq: number;
  /** Display code and MSA eligibility from the structure hierarchy. */
  code?: string;
  /** Component name from the structure, e.g. VAL or MSE. */
  name?: string;
  protein?: boolean;
  /** Atom name, set only for ligand tokens. */
  atom?: string;
}

export interface ChainSegment {
  chain: string;
  /** Inclusive start index into the ordered residue list. */
  start: number;
  /** Inclusive end index into the ordered residue list. */
  end: number;
}

/** Beyond this the ImageData allocation alone would be hundreds of megabytes. */
export const MAX_PAE_SIZE = 4000;

const STRUCTURE_FORMATS: Array<{ pattern: RegExp; format: StructureFormat }> = [
  { pattern: /\.(?:cif|mmcif)$/i, format: "mmcif" },
  { pattern: /\.(?:pdb|ent)$/i, format: "pdb" },
];

/** The backend classifies predicted structures under this download category. */
const STRUCTURE_CATEGORY = "pdb";

/**
 * Every filename this file could be known by, with the original case kept.
 * The label is sometimes a display name like "Structure PDB" rather than a
 * filename, so the key and the URL are read too.
 */
export function resultFilenames(file: ResultFileRef): string[] {
  const names = [file.key, file.label, file.url]
    .filter((value): value is string => !!value)
    .map((value) => basename(value))
    .filter((name) => name.length > 0);
  return [...new Set(names)];
}

/** The same names lower-cased, for the case-insensitive matching below. */
function filenameCandidates(file: ResultFileRef): string[] {
  return [...new Set(resultFilenames(file).map((name) => name.toLowerCase()))];
}

/** mmCIF over PDB, and a classified structure over a look-alike input file. */
export function findStructureArtifact(
  files: readonly ResultFileRef[]
): StructureArtifact | null {
  let best: { artifact: StructureArtifact; rank: number } | null = null;

  for (const file of files) {
    const candidates = filenameCandidates(file);
    // Ordered mmCIF first, so this also settles a file whose fields disagree.
    const match = STRUCTURE_FORMATS.find((entry) =>
      candidates.some((name) => entry.pattern.test(name))
    );
    if (!match) continue;

    const categoryRank =
      file.category?.toLowerCase() === STRUCTURE_CATEGORY ? 0 : 2;
    const formatRank = match.format === "mmcif" ? 0 : 1;
    const rank = categoryRank + formatRank;

    if (!best || rank < best.rank) {
      best = { artifact: { ...file, format: match.format }, rank };
    }
  }

  return best?.artifact ?? null;
}

/** Both published layouts name the metrics after the exported structure. */
export function artifactsForStructure(
  files: readonly ResultFileRef[],
  structure: StructureArtifact | null
): readonly ResultFileRef[] {
  const stem = structureStem(structure);
  if (!stem) return files;
  const prefix = `${stem}_`;
  const suffix =
    /^(?:pae(?:_\d+)?|\d+_pae|ptm|iptm|chainwise(?:_ptm|_iptm|_ipsae)?|(?:(?:boltz|alphafold2|colabfold|colabfold2)_)?msa)\.tsv$/;
  return files.filter((file) => {
    const name = basename(file.key).toLowerCase();
    return name.startsWith(prefix) && suffix.test(name.slice(prefix.length));
  });
}

function structureStem(
  structure?: StructureArtifact | null
): string | undefined {
  return structure?.key
    .match(/\/top_ranked_structures\/([^/]+)\.(?:cif|mmcif|pdb|ent)$/i)?.[1]
    .toLowerCase();
}

const RANKED_PAE_SUFFIX = /(?:_pae_(\d+)|_(\d+)_pae)\.tsv$/;
const PAE_SUFFIX = /(?:^|[_-])pae(?:_\d+)?\.tsv$/;

/** The rank convention of layouts where the structure publisher specifies it. */
export function publishedModelRank(
  structure: StructureArtifact | null
): number | undefined {
  const key = structure?.key ?? "";
  if (
    /\/(?:boltz|alphafold2\/(?:standard|split_msa_prediction))\/top_ranked_structures\//i.test(
      key
    )
  )
    return 0;
  if (
    /\/top_ranked_structures\/[^/]+_(?:af2|bz2)_(?:mmseqs|af2msa|af3msa|server|byo)\./i.test(
      key
    )
  )
    return 1;
  return undefined;
}

export function paeArtifactRank(
  file: ResultFileRef | null
): number | undefined {
  if (!file) return undefined;
  for (const name of filenameCandidates(file)) {
    const model = name.match(RANKED_PAE_SUFFIX);
    if (model) return Number(model[1] ?? model[2]);
  }
  return undefined;
}

/**
 * The structure is the top-ranked model. Some producers number ranks from 1.
 */
export function findPaeArtifact(
  files: readonly ResultFileRef[],
  expectedRank?: number
): ResultFileRef | null {
  let best: { file: ResultFileRef; rank: number } | null = null;

  for (const file of files) {
    for (const name of filenameCandidates(file)) {
      if (!PAE_SUFFIX.test(name)) continue;

      const model = name.match(RANKED_PAE_SUFFIX);
      const rank = model ? Number(model[1] ?? model[2]) : Infinity;
      if (
        model &&
        (expectedRank === undefined ? rank > 1 : rank !== expectedRank)
      )
        continue;

      if (!best || rank < best.rank) {
        best = { file, rank };
      }
    }
  }

  return best?.file ?? null;
}

/** Global confidence metrics a run reports as `<sample>_<metric>.tsv`. */
export type PredictionMetric = "ptm" | "iptm";

/** One chain pair's score, from a `<sample>_chainwise_<metric>.tsv`. */
export interface ChainPairScore {
  pair: string;
  value: number;
}

export interface MsaCoverage {
  /** Aligned sequences in the file, including any beyond the drawn cap. */
  totalSequences: number;
  /** Sequences represented in `covered`. */
  sequences: number;
  /** Residue positions. */
  length: number;
  /** Query in display column order, including expanded chain copies. */
  query: string;
  /** The TSV supplied a chain-copy layout. */
  hasChainSpans: boolean;
  /** Row-major bitmap, 1 where a sequence covers a position. */
  covered: Uint8Array;
  /** Sequences covering each position, counted over every row in the file. */
  perPosition: Uint32Array;
  /** Identity to the query per retained sequence, most-similar first. */
  identity: Float32Array;
}

/** Gap/padding token in these MSA matrices; 0-20 are residue types. */
const MSA_GAP_TOKEN = 21;
const MSA_ALPHABET = "ACDEFGHIKLMNPQRSTVWYX-";

/** Rows kept for the coverage bitmap. Deeper alignments are strided down. */
export const MAX_MSA_ROWS = 2048;

/** Find the MSA matrix, emitted as `<sample>[_<tool>]_msa.tsv`. */
export function findMsaArtifact(
  files: readonly ResultFileRef[]
): ResultFileRef | null {
  return (
    files.find((file) =>
      filenameCandidates(file).some((name) => name.endsWith("_msa.tsv"))
    ) ?? null
  );
}

export function findChainwiseArtifact(
  files: readonly ResultFileRef[],
  metric: "ipsae" | PredictionMetric,
  structure?: StructureArtifact | null
): ResultFileRef | null {
  const stem = structureStem(structure);
  const suffix = `_chainwise_${metric}.tsv`;
  const find = (ending: string) =>
    files.find((file) =>
      stem
        ? basename(file.key).toLowerCase() === `${stem}${ending}`
        : filenameCandidates(file).some((name) => name.endsWith(ending))
    );
  return (
    find(suffix) ?? (metric === "iptm" ? find("_chainwise.tsv") : null) ?? null
  );
}

/**
 * `A:B\t0.39` rows, highest first. One column per model, named by the header
 * (`\t0`, or `\t1..\t5` for ColabFold); the lowest index is the model on screen.
 */
export function parseChainPairScores(
  text: string,
  unorderedPairs = false,
  expectedRank?: number
): ChainPairScore[] {
  const rows = text.split(/\r?\n/);
  const valueColumn = topRankedColumn(rows, expectedRank);
  if (valueColumn === null) return [];
  const scores: ChainPairScore[] = [];
  const reported = new Set<string>();

  for (const row of rows) {
    const cells = row.split(/\t/).map((cell) => cell.trim());
    const pair = cells[0];
    if (!pair || !/^[^:]+:[^:]+$/.test(pair)) continue;
    reported.add(pair);

    const score = cells[valueColumn];
    if (!score) continue;
    const value = Number(score);
    if (!isConfidenceScore(value)) continue;
    scores.push({ pair, value });
  }

  if (unorderedPairs) {
    for (const { pair, value } of [...scores]) {
      const [first, second] = pair.split(":");
      const reverse = `${second}:${first}`;
      if (!reported.has(reverse)) scores.push({ pair: reverse, value });
    }
  }
  return scores.sort((a, b) => b.value - a.value);
}

/** The top model's column. A legacy file can have one unlabeled score per pair. */
function topRankedColumn(
  rows: readonly string[],
  expectedRank: number | undefined
): number | null {
  for (const row of rows) {
    const cells = row.split(/\t/);
    // The header is the one row with no pair label.
    if (cells.length < 2 || cells[0].trim()) continue;

    const ranks = cells.slice(1).map((cell) => parseRank(cell.trim()));
    const rank = expectedRank ?? (ranks.includes(0) ? 0 : 1);
    const index = ranks.indexOf(rank);
    if (index >= 0) return index + 1;
    if (ranks.some((value) => value !== null)) return null;
    break;
  }
  return rows.some((row) => row.split("\t").length > 2) ? null : 1;
}

export interface ChainPairMatrix {
  chains: string[];
  /**
   * Row-major and directional: `rows[i][j]` is chain i against chain j, which may
   * differ from `rows[j][i]`. Null on the diagonal and for any direction the file
   * leaves out, so never fill a null from its opposite.
   */
  rows: Array<Array<number | null>>;
}

/**
 * Row against column, filling only the directions the file lists.
 * The diagonal is always empty.
 */
export function buildChainPairMatrix(
  scores: readonly ChainPairScore[]
): ChainPairMatrix {
  const byPair = new Map<string, number>();
  const seen = new Set<string>();

  for (const { pair, value } of scores) {
    const [left, right] = pair.split(":");
    if (!left || !right) continue;
    seen.add(left);
    seen.add(right);
    byPair.set(`${left}:${right}`, value);
  }

  // Codepoint order, so A-Z sorts before a-z the way the chain labels run.
  const chains = [...seen].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const rows = chains.map((rowChain) =>
    chains.map((colChain) =>
      rowChain === colChain
        ? null
        : (byPair.get(`${rowChain}:${colChain}`) ?? null)
    )
  );

  return { chains, rows };
}

/**
 * Into a coverage bitmap plus per-position depth. Rows past `MAX_MSA_ROWS` still
 * count toward the depth but are left out of the bitmap, which is only pixels tall.
 */
export function parseMsaCoverage(text: string): MsaCoverage {
  const firstLine = readLine(text, 0);
  if (firstLine === null) {
    throw new Error("The MSA file is empty.");
  }

  const hasSpans = firstLine.content.startsWith("#spans\t");
  const data = hasSpans ? readLine(text, firstLine.end) : firstLine;
  if (!data) throw new Error("The MSA file contains no data rows.");

  const length = splitCells(data.content).length;
  if (length === 0) {
    throw new Error("The MSA file contains no residue positions.");
  }

  const columns = hasSpans ? expandMsaColumns(firstLine.content, length) : null;
  const totalRows = countDataLines(text, data.start);
  const stride = Math.max(1, Math.ceil(totalRows / MAX_MSA_ROWS));
  const keptRows = Math.ceil(totalRows / stride);

  const covered = new Uint8Array(keptRows * length);
  const perPosition = new Uint32Array(length);
  const identity = new Float32Array(keptRows);
  // Row 0 is the query; every other row's identity is measured against it.
  const query = new Int16Array(length).fill(MSA_GAP_TOKEN);

  let cursor = data.start;
  let row = 0;
  let keptRow = 0;
  let col = 0;
  let keepingRow = true;
  let matches = 0;

  const finishRow = () => {
    if (col !== length)
      throw new Error(
        `The MSA row ${row + 1} must contain ${length} positions.`
      );
    if (keepingRow && keptRow < keptRows) {
      identity[keptRow] = matches / length;
      keptRow++;
    }
    row++;
    keepingRow = row % stride === 0;
    col = 0;
    matches = 0;
  };

  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);

    if (code === NEWLINE || code === RETURN) {
      if (col > 0) finishRow();
      cursor++;
      continue;
    }

    if (isSeparator(code)) {
      cursor++;
      continue;
    }

    const end = scanNumberEnd(text, cursor);
    const token = Number(text.slice(cursor, end));
    if (!Number.isInteger(token) || token < 0 || token > MSA_GAP_TOKEN) {
      throw new Error(
        `The MSA row ${row + 1} contains an invalid residue token.`
      );
    }
    if (col >= length)
      throw new Error(
        `The MSA row ${row + 1} must contain ${length} positions.`
      );
    if (row === 0) query[col] = token;
    // ProteinFold compares the full aligned row, including gap-gap matches.
    if (token === query[col]) matches++;
    if (token !== MSA_GAP_TOKEN) {
      perPosition[col]++;
      if (keepingRow && keptRow < keptRows) covered[keptRow * length + col] = 1;
    }

    col++;
    cursor = end;
  }
  if (col > 0) finishRow();

  const sequences = Math.min(keptRow, keptRows);
  const coverage = {
    totalSequences: row,
    sequences,
    length,
    query: Array.from(query, (token) => MSA_ALPHABET[token]).join(""),
    hasChainSpans: hasSpans,
    perPosition,
    ...sortRowsByIdentity(covered, identity, sequences, length),
  };
  return columns ? remapMsaColumns(coverage, columns) : coverage;
}

/** Legacy ColabFold exports one span per unique sequence, in query order. */
export function expandColabfoldMsaCopies(
  coverage: MsaCoverage,
  residues: readonly ResidueRef[]
): MsaCoverage {
  if (coverage.hasChainSpans || coverage.length >= residues.length)
    return coverage;

  let query = "";
  const offsets = new Map<string, number>();
  const columns: number[] = [];
  for (const { start, end } of buildChainSegments(residues)) {
    const sequence = residues
      .slice(start, end + 1)
      .map(({ code }) => (code?.length === 1 ? code : "?"))
      .join("");
    let offset = offsets.get(sequence);
    if (offset === undefined) {
      offset = query.length;
      offsets.set(sequence, offset);
      query += sequence;
    }
    for (let index = 0; index < sequence.length; index++) {
      columns.push(offset + index);
    }
  }
  return query === coverage.query
    ? remapMsaColumns(coverage, columns)
    : coverage;
}

function remapMsaColumns(
  coverage: MsaCoverage,
  columns: readonly number[]
): MsaCoverage {
  const length = columns.length;
  const covered = new Uint8Array(coverage.sequences * length);
  for (let row = 0; row < coverage.sequences; row++) {
    const source = row * coverage.length;
    const target = row * length;
    columns.forEach((col, index) => {
      covered[target + index] = coverage.covered[source + col];
    });
  }
  return {
    ...coverage,
    length,
    query: columns.map((col) => coverage.query[col]).join(""),
    covered,
    perPosition: Uint32Array.from(columns, (col) => coverage.perPosition[col]),
  };
}

/** ProteinFold stores one alignment span per entity and one display span per copy. */
function expandMsaColumns(header: string, width: number): number[] {
  const [, lengthsField, entitiesField] = header.split("\t");
  const lengths = lengthsField?.split(",").map(Number) ?? [];
  const entities = entitiesField?.split(",").map(Number) ?? [];
  const entityLengths = new Map<number, number>();
  const error = new Error("The MSA chain spans do not match the alignment.");
  if (!lengths.length || lengths.length !== entities.length) throw error;

  lengths.forEach((length, index) => {
    const entity = entities[index];
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      !Number.isSafeInteger(entity) ||
      entity < 0 ||
      (entityLengths.has(entity) && entityLengths.get(entity) !== length)
    )
      throw error;
    entityLengths.set(entity, length);
  });

  const offsets: number[] = [];
  let columns = 0;
  for (let entity = 0; entity < entityLengths.size; entity++) {
    const length = entityLengths.get(entity);
    if (length === undefined) throw error;
    offsets.push(columns);
    columns += length;
  }
  if (columns !== width) throw error;

  return lengths.flatMap((length, index) =>
    Array.from({ length }, (_, col) => offsets[entities[index]] + col)
  );
}

/** Most-similar-first, which is what makes the image a gradient not a noisy band. */
function sortRowsByIdentity(
  covered: Uint8Array,
  identity: Float32Array,
  sequences: number,
  length: number
): { covered: Uint8Array; identity: Float32Array } {
  const order = Array.from({ length: sequences }, (_, index) => index).sort(
    (a, b) => identity[b] - identity[a]
  );

  const sortedCovered = new Uint8Array(sequences * length);
  const sortedIdentity = new Float32Array(identity.length);

  order.forEach((from, to) => {
    const start = from * length;
    sortedCovered.set(covered.subarray(start, start + length), to * length);
    sortedIdentity[to] = identity[from];
  });

  return { covered: sortedCovered, identity: sortedIdentity };
}

/** ipTM only exists for multimers, so a missing file is expected, not an error. */
export function findMetricArtifact(
  files: readonly ResultFileRef[],
  metric: PredictionMetric,
  structure?: StructureArtifact | null
): ResultFileRef | null {
  const stem = structureStem(structure);
  const suffix = `_${metric}.tsv`;
  for (const file of files) {
    if (stem) {
      if (basename(file.key).toLowerCase() === `${stem}${suffix}`) return file;
      continue;
    }
    const candidates = filenameCandidates(file);
    if (candidates.some((name) => name.endsWith(`_chainwise${suffix}`)))
      continue;
    if (candidates.some((name) => name.endsWith(suffix))) return file;
  }
  return null;
}

/** Read rank labels separately from the confidence values they identify. */
export function parseModelScores(text: string) {
  const ranked = new Map<number, number | null>();
  const scalars: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = /[\t,]/.test(line)
      ? line.split(/[\t,]/).map((cell) => cell.trim())
      : splitCells(line);
    if (cells.length >= 2) {
      const rank = parseRank(cells[0]);
      if (rank === null) continue;
      const value = cells[1] ? Number(cells[1]) : NaN;
      ranked.set(rank, isConfidenceScore(value) ? value : null);
    } else {
      const value = Number(cells[0]);
      if (isConfidenceScore(value)) scalars.push(value);
    }
  }

  const topRank = ranked.has(0) ? 0 : ranked.has(1) ? 1 : undefined;
  return {
    topRank,
    scoreForRank: (rank: number | undefined = topRank) => {
      if (!ranked.size) return scalars.length === 1 ? scalars[0] : null;
      return rank === undefined ? null : (ranked.get(rank) ?? null);
    },
  };
}

function parseRank(text: string): number | null {
  return /^\d+$/.test(text) ? Number(text) : null;
}

function isConfidenceScore(value: number): boolean {
  return value >= 0 && value <= 1;
}

/**
 * Tolerates tab or comma separators, an optional header row and an index column.
 *
 * @throws Error with a user-presentable message when the file is not square.
 */
export function parsePaeMatrix(text: string): PaeMatrix {
  // 100+ MB files, so scan once instead of allocating a string per value.
  const { size, offset, indexBase, dataStart } = readMatrixShape(text);

  if (size > MAX_PAE_SIZE) {
    throw new Error(
      `The PAE matrix is too large to display (${size} residues, limit ${MAX_PAE_SIZE}).`
    );
  }

  const values = new Float32Array(size * size);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let total = 0;

  let cursor = dataStart;
  const length = text.length;
  let row = 0;
  let col = -offset;

  while (cursor < length && row < size) {
    const code = text.charCodeAt(cursor);

    if (code === NEWLINE || code === RETURN) {
      // Needs a cell, so a CRLF's second half is not read as an empty row.
      if (col > -offset) {
        if (col !== size) {
          throw new Error(
            `Row ${
              row + 1
            } of the PAE matrix has ${col} values, expected ${size}.`
          );
        }
        row++;
        col = -offset;
      }
      cursor++;
      continue;
    }

    if (isSeparator(code)) {
      cursor++;
      continue;
    }

    const end = scanNumberEnd(text, cursor);
    const value = Number(text.slice(cursor, end));
    if (!Number.isFinite(value)) {
      throw new Error(
        `The PAE matrix contains a non-numeric value at row ${
          row + 1
        }, column ${col + offset + 1}.`
      );
    }

    if (col >= 0) {
      if (value < 0)
        throw new Error("The PAE matrix contains a negative error value.");
      if (col >= size) {
        throw new Error(
          `Row ${row + 1} of the PAE matrix has more than ${size} values.`
        );
      }
      const cell = Math.fround(value);
      values[row * size + col] = cell;
      total += cell;
      if (cell < min) min = cell;
      if (cell > max) max = cell;
    } else if (value !== indexBase + row) {
      throw new Error(
        `The PAE matrix index column does not match its row numbering at row ${
          row + 1
        }.`
      );
    }

    col++;
    cursor = end;
  }

  // A file with no trailing newline leaves the last row uncounted.
  if (col === size) {
    row++;
  } else if (col > -offset) {
    throw new Error(
      `Row ${row + 1} of the PAE matrix has ${col} values, expected ${size}.`
    );
  }
  if (row !== size) {
    throw new Error(`The PAE matrix has ${row} rows, expected ${size}.`);
  }

  const chainSegments = readPaeChainSegments(text, dataStart, size);
  return { size, values, min, max, mean: total / values.length, chainSegments };
}

function readPaeChainSegments(
  text: string,
  dataStart: number,
  size: number
): ChainSegment[] | undefined {
  const header = text.slice(0, dataStart).trim();
  const prefix = "# token_chains\t";
  if (!header.startsWith(prefix)) return;
  const field = header.slice(prefix.length);
  // The exporter uses a TSV writer, which quotes and escapes the JSON field.
  const json = field.startsWith('"')
    ? field.slice(1, -1).replaceAll('""', '"')
    : field;
  const error = new Error("The PAE chain metadata does not match the matrix.");
  let runs: unknown;
  try {
    runs = JSON.parse(json);
  } catch {
    throw error;
  }
  if (!Array.isArray(runs)) throw error;
  let start = 0;
  const segments: ChainSegment[] = [];
  for (const run of runs) {
    if (
      !Array.isArray(run) ||
      run.length !== 2 ||
      typeof run[0] !== "string" ||
      !run[0] ||
      typeof run[1] !== "number" ||
      !Number.isSafeInteger(run[1]) ||
      run[1] <= 0 ||
      run[1] > size - start
    )
      throw error;
    const next = start + run[1];
    segments.push({ chain: run[0], start, end: next - 1 });
    start = next;
  }
  if (start !== size) throw error;
  return segments;
}

const NEWLINE = 10;
const RETURN = 13;

function isSeparator(code: number): boolean {
  // tab, space, comma
  return code === 9 || code === 32 || code === 44;
}

function scanNumberEnd(text: string, start: number): number {
  let cursor = start;
  const length = text.length;
  while (cursor < length) {
    const code = text.charCodeAt(cursor);
    if (code === NEWLINE || code === RETURN || isSeparator(code)) break;
    cursor++;
  }
  return cursor;
}

/**
 * Header row, index column and width. The row count is what tells an index column
 * apart, since a real first column often reads 0, 1, 2, ... too.
 */
function readMatrixShape(text: string): {
  size: number;
  offset: number;
  indexBase: number;
  dataStart: number;
} {
  const firstLine = readLine(text, 0);
  if (firstLine === null) {
    throw new Error("The PAE file is empty.");
  }

  let firstDataLine = firstLine;
  let cells = splitCells(firstDataLine.content);
  if (cells.some((cell) => !isNumeric(cell))) {
    const next = readLine(text, firstDataLine.end);
    if (next === null) {
      throw new Error("The PAE file contains no data rows.");
    }
    firstDataLine = next;
    cells = splitCells(firstDataLine.content);
  }

  const rows = countDataLines(text, firstDataLine.start);
  const width = cells.length;
  if (rows === 0 || width === 0) {
    throw new Error("The PAE file contains no data rows.");
  }

  // One cell wider than tall, counting from 0 or 1. Verified again while parsing.
  const firstCell = Number(cells[0]);
  const offset =
    width === rows + 1 && (firstCell === 0 || firstCell === 1) ? 1 : 0;
  const size = width - offset;
  if (size !== rows) {
    throw new Error(
      `The PAE matrix is not square (${rows} rows by ${size} columns).`
    );
  }

  return {
    size,
    offset,
    indexBase: offset === 1 ? Number(cells[0]) : 0,
    dataStart: firstDataLine.start,
  };
}

function countDataLines(text: string, from: number): number {
  let count = 0;
  let hasContent = false;

  for (let cursor = from; cursor < text.length; cursor++) {
    const code = text.charCodeAt(cursor);
    if (code === NEWLINE || code === RETURN) {
      if (hasContent) count++;
      hasContent = false;
    } else if (code !== 32 && code !== 9) {
      hasContent = true;
    }
  }
  if (hasContent) count++;

  return count;
}

function readLine(
  text: string,
  from: number
): { start: number; end: number; content: string } | null {
  let start = from;
  const length = text.length;

  while (start < length) {
    const code = text.charCodeAt(start);
    if (code === NEWLINE || code === RETURN) start++;
    else break;
  }
  if (start >= length) return null;

  let end = start;
  while (end < length) {
    const code = text.charCodeAt(end);
    if (code === NEWLINE || code === RETURN) break;
    end++;
  }

  const content = text.slice(start, end);
  if (!content.trim()) return null;
  return { start, end, content };
}

function splitCells(line: string): string[] {
  return line
    .trim()
    .split(/[\t, ]+/)
    .filter((cell) => cell.length > 0);
}

/**
 * `"A42"` to the token indices it covers. A ligand residue covers one index per
 * atom, so selecting it in the viewer highlights every one of its matrix rows.
 */
export function buildResidueLookup(
  residues: readonly ResidueRef[]
): Map<string, number[]> {
  const lookup = new Map<string, number[]>();
  residues.forEach((residue, index) => {
    const key = formatResidueToken(residue);
    const found = lookup.get(key);
    if (found) found.push(index);
    else lookup.set(key, [index]);
  });
  return lookup;
}

/**
 * The `A42` format the Mol* viewer exchanges. Always residue-level: the viewer
 * selects whole residues, so every atom of a ligand shares one token.
 */
export function formatResidueToken(residue: ResidueRef): string {
  // Keep A12 readable and distinguish chain A1, residue 2 from chain A, residue 12.
  const chain = /^[A-Za-z]+$/.test(residue.chain)
    ? residue.chain
    : `${encodeURIComponent(residue.chain)}:`;
  return `${chain}${residue.seq}`;
}

export function parseSelectionToken(token: string) {
  const match = token.match(/^([A-Za-z]+|[^,:]*:)(-?\d+)(?:-\1(-?\d+))?$/);
  if (!match) return null;
  const resStart = Number(match[2]);
  const resEnd = Number(match[3] ?? match[2]);
  if (!Number.isSafeInteger(resStart) || !Number.isSafeInteger(resEnd))
    return null;
  try {
    const chain = match[1].endsWith(":")
      ? decodeURIComponent(match[1].slice(0, -1))
      : match[1];
    return { chain, resStart, resEnd };
  } catch {
    return null;
  }
}

/** Shift removes a fully selected range and adds a partially selected one. */
export function updateResidueSelection(
  current: readonly number[],
  indices: readonly number[],
  shift: boolean
): number[] {
  const selected = new Set(shift ? current : []);
  const remove = shift && indices.every((index) => selected.has(index));
  for (const index of indices) {
    if (remove) selected.delete(index);
    else selected.add(index);
  }
  return [...selected].sort((a, b) => a - b);
}

/** Contiguous display bands, keeping the gaps in a disjoint selection visible. */
export function selectionBands(indices: Iterable<number>) {
  const bands: { start: number; end: number }[] = [];
  for (const index of [...indices].sort((a, b) => a - b)) {
    const last = bands[bands.length - 1];
    if (last && index === last.end + 1) last.end = index;
    else bands.push({ start: index, end: index });
  }
  return bands;
}

/** Group an ordered residue list into contiguous per-chain segments. */
export function buildChainSegments(
  residues: readonly ResidueRef[]
): ChainSegment[] {
  const segments: ChainSegment[] = [];
  for (let index = 0; index < residues.length; index++) {
    const chain = residues[index].chain;
    const last = segments[segments.length - 1];
    if (last && last.chain === chain) {
      last.end = index;
    } else {
      segments.push({ chain, start: index, end: index });
    }
  }
  return segments;
}

/** Group selected tokens by consecutive residue number, counting ligand atoms once. */
export function selectedResidueRanges(
  indices: readonly number[],
  residues: readonly ResidueRef[]
) {
  const ranges: { first: ResidueRef; last: ResidueRef; count: number }[] = [];
  for (const index of [...new Set(indices)].sort((a, b) => a - b)) {
    const residue = residues[index];
    if (!residue) continue;
    const range = ranges.at(-1);
    if (range && range.last.chain === residue.chain) {
      if (range.last.seq === residue.seq) continue;
      if (range.last.seq + 1 === residue.seq) {
        range.last = residue;
        range.count++;
        continue;
      }
    }
    ranges.push({ first: residue, last: residue, count: 1 });
  }
  return ranges;
}

/** Collapse sorted indices into `A12-A20` / `A56` tokens for the Mol* viewer. */
export function residueIndicesToTokens(
  indices: readonly number[],
  residues: readonly ResidueRef[]
): string[] {
  return selectedResidueRanges(indices, residues).map(({ first, last }) =>
    first === last
      ? formatResidueToken(first)
      : `${formatResidueToken(first)}-${formatResidueToken(last)}`
  );
}

function basename(pathOrUrl: string): string {
  const withoutQuery = pathOrUrl.split(/[?#]/)[0];
  const parts = withoutQuery.split(/[/\\]/);
  return parts[parts.length - 1] ?? pathOrUrl;
}

function isNumeric(cell: string): boolean {
  return cell.length > 0 && Number.isFinite(Number(cell));
}
