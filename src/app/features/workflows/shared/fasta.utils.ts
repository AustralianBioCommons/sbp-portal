import { Molecule } from "openchemlib";

export interface SequenceValidationResult {
  valid: boolean;
  errorMessage?: string;
}

export interface MultiFastaValidationResult {
  valid: boolean;
  errorMessage?: string;
  sequenceCount: number;
  sequenceLengths: number[];
}

/**
 * Validates a single FASTA sequence name — the identifier text that follows
 * the ">" character on a header line.  The same rules applied when parsing
 * multi-FASTA blocks (non-empty, no surrounding whitespace, no embedded
 * spaces that would split the ID from a description field).
 */
export function validateFastaHeader(
  name: string,
  existingNames?: string[]
): SequenceValidationResult {
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, errorMessage: "Sequence name is required" };
  }
  if (/\s/.test(trimmed)) {
    return {
      valid: false,
      errorMessage: "Sequence name must not contain spaces",
    };
  }
  if (trimmed.includes("_")) {
    return {
      valid: false,
      errorMessage: "Sequence name must not contain underscores",
    };
  }
  if (existingNames?.some((n) => n.trim() === trimmed)) {
    return { valid: false, errorMessage: "Sequence name must be unique" };
  }
  return { valid: true };
}

/**
 * Normalizes single-entity sequence input as it's typed or pasted: drops any
 * FASTA header lines (">...") and strips all whitespace, so pasting a whole
 * FASTA record is read as sequence-only text.
 */
export function normalizeSequencePaste(value: string): string {
  return value
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("")
    .replace(/\s+/g, "");
}

export interface CcdLookupResult {
  valid: boolean;
  name?: string;
  errorMessage?: string;
}

/**
 * Supported Chemical Component Dictionary (CCD) ligand codes.
 * CCD codes are standardised by the wwPDB: https://www.wwpdb.org/data/ccd
 * A searchable list of all CCD entries is available at:
 * https://www.ebi.ac.uk/pdbe-srv/pdbechem/ and https://www.rcsb.org/ligand
 *
 * Note: this list of 20 compounds is consistent with the ligands supported
 * by the standard AlphaFold Server
 * (https://alphafoldserver.com/faq#what-biological-molecule-types-can-be-modeled-with-alphafold-server).
 */
export const CCD_COMPOUNDS: Record<string, string> = {
  ADP: "Adenosine diphosphate",
  ATP: "Adenosine triphosphate",
  AMP: "Adenosine phosphate",
  GTP: "Guanosine-5'-triphosphate",
  GDP: "Guanosine-5'-diphosphate",
  FAD: "Flavin-adenine dinucleotide",
  NAD: "Nicotinamide-adenine-dinucleotide",
  NAP: "Nicotinamide-adenine-dinucleotide-phosphate (NADP)",
  NDP: "Dihydro-nicotinamide-adenine-dinucleotide-phosphate (NADPH)",
  HEM: "Heme",
  HEC: "Heme C",
  PLM: "Palmitic acid",
  OLA: "Oleic acid",
  MYR: "Myristic acid",
  CIT: "Citric acid",
  CLA: "Chlorophyll A",
  CHL: "Chlorophyll B",
  BCL: "Bacteriochlorophyll A",
  BCB: "Bacteriochlorophyll B",
};

/**
 * Derives a filesystem/glob-safe sequence ID from a FASTA header: the first
 * whitespace-delimited token, with anything outside [A-Za-z0-9._-] replaced by
 * "_". WISPS writes one split file per sequence named `<id>.fasta`, and
 * Nextflow treats characters like "[" "]" "*" "?" in paths as glob patterns,
 * so NCBI-style headers ("NP_414544.1 homoserine kinase [E. coli ...]") must
 * be reduced to a safe ID before being used as a filename.
 */
export function fastaHeaderToId(header: string): string {
  const firstToken = header.trim().split(/\s+/)[0] ?? "";
  return firstToken.replace(/[^A-Za-z0-9._-]+/g, "_");
}

function createSequenceValidator(
  pattern: RegExp,
  emptyMessage: string,
  invalidMessage: string
): (sequence: string) => SequenceValidationResult {
  return (sequence: string): SequenceValidationResult => {
    const normalized = sequence.replace(/\s+/g, "").toUpperCase();
    if (!normalized) {
      return { valid: false, errorMessage: emptyMessage };
    }
    if (!pattern.test(normalized)) {
      return { valid: false, errorMessage: invalidMessage };
    }
    return { valid: true };
  };
}

const CANONICAL_AA_REGEX = /^[ARNDCQEGHILKMFPSTWYV]+$/;

/**
 * Validates a protein sequence against the 20 canonical amino acids
 * (ARNDCQEGHILKMFPSTWYV). This is consistent with the standard AlphaFold
 * Server input: https://alphafoldserver.com
 * Whitespace is stripped before validation.
 */
export const validateProteinSequence = createSequenceValidator(
  CANONICAL_AA_REGEX,
  "Protein sequence is required",
  "Protein sequence must contain only the 20 canonical amino acid letters"
);

/**
 * Validates a multi-FASTA protein input.
 * - Input must not be empty.
 * - Each entry must have a FASTA header line starting with ">".
 * - Headers must be unique within the input.
 * - Sequences must contain only canonical amino acids (ARNDCQEGHILKMFPSTWYV).
 */
export function validateMultiFastaProtein(
  input: string
): MultiFastaValidationResult {
  const trimmed = input.trim();

  if (!trimmed) {
    return {
      valid: false,
      errorMessage: "At least one FASTA sequence is required",
      sequenceCount: 0,
      sequenceLengths: [],
    };
  }

  if (!trimmed.startsWith(">")) {
    return {
      valid: false,
      errorMessage:
        'Input must be in FASTA format: each entry needs a header line starting with ">".',
      sequenceCount: 0,
      sequenceLengths: [],
    };
  }

  const blocks = trimmed.split(/\n(?=>)/);
  const headers = new Set<string>();
  const sequenceLengths: number[] = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    const headerLine = lines[0];

    if (!headerLine.startsWith(">")) {
      return {
        valid: false,
        errorMessage: 'Each FASTA entry must begin with a ">" header line.',
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    const header = headerLine.slice(1).trim();

    if (!header) {
      return {
        valid: false,
        errorMessage:
          'FASTA header cannot be empty (the ">" line must contain text after it).',
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    const id = fastaHeaderToId(header);

    if (!id.replace(/[._-]/g, "")) {
      return {
        valid: false,
        errorMessage: `FASTA header "${header}" must start with an ID containing letters or numbers`,
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    if (headers.has(id)) {
      return {
        valid: false,
        errorMessage: `Duplicate sequence ID "${id}" (from header "${header}"). The first word of each header must be unique`,
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    headers.add(id);

    const sequenceLines = lines.slice(1).map((l) => l.trim());
    const sequence = sequenceLines
      .filter((l) => l.length > 0)
      .join("")
      .toUpperCase();

    if (!sequence) {
      return {
        valid: false,
        errorMessage: `No sequence found for header "${header}"`,
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    if (sequenceLines.some((l) => /\s/.test(l))) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" must not contain spaces`,
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    if (!CANONICAL_AA_REGEX.test(sequence)) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" contains invalid characters. Only canonical amino acids (ARNDCQEGHILKMFPSTWYV) are allowed`,
        sequenceCount: 0,
        sequenceLengths: [],
      };
    }

    sequenceLengths.push(sequence.length);
  }

  return { valid: true, sequenceCount: headers.size, sequenceLengths };
}

/**
 * Parses a validated multi-FASTA string into an array of id/header/sequence
 * entries, where `id` is the safe ID derived via `fastaHeaderToId`.
 * Assumes the input has already passed `validateMultiFastaProtein`.
 */
export function parseMultiFasta(
  input: string
): Array<{ id: string; header: string; sequence: string }> {
  return input
    .trim()
    .split(/\n(?=>)/)
    .map((block) => {
      const lines = block.split("\n");
      const header = lines[0].slice(1).trim();
      return {
        id: fastaHeaderToId(header),
        header,
        sequence: lines.slice(1).join("").replace(/\s+/g, "").toUpperCase(),
      };
    });
}

/**
 * Checks that no sequence ID appears in both FASTA inputs.
 * Assumes both inputs have already passed `validateMultiFastaProtein`.
 */
export function validateUniqueHeadersAcrossInputs(
  input1: string,
  input2: string
): SequenceValidationResult {
  const headers1 = new Set(parseMultiFasta(input1).map((e) => e.id));
  const duplicates = parseMultiFasta(input2)
    .map((e) => e.id)
    .filter((h) => headers1.has(h));
  if (duplicates.length === 0) return { valid: true };
  return {
    valid: false,
    errorMessage: `Sequence ID${
      duplicates.length > 1 ? "s" : ""
    } must be unique across query and target. Duplicate${
      duplicates.length > 1 ? "s" : ""
    }: ${duplicates.map((h) => `"${h}"`).join(", ")}`,
  };
}

export const validateDnaSequence = createSequenceValidator(
  /^[ATGC]+$/,
  "DNA sequence is required",
  "DNA sequence must use valid DNA characters only (A, T, G, C)"
);

export const validateRnaSequence = createSequenceValidator(
  /^[AUGC]+$/,
  "RNA sequence is required",
  "RNA sequence must use valid RNA characters only (A, U, G, C)"
);

export function lookupCcdCompound(code: string): CcdLookupResult {
  const normalized = code.trim().toUpperCase();

  if (!/^[A-Z0-9]{1,5}$/.test(normalized)) {
    return {
      valid: false,
      errorMessage:
        "Ligand CCD code must be 1–5 alphanumeric characters (e.g. ATP, HEM)",
    };
  }

  const name = CCD_COMPOUNDS[normalized];
  if (name) {
    return { valid: true, name };
  }

  return {
    valid: false,
    errorMessage: `"${normalized}" is not in the supported CCD list`,
  };
}

export interface BulkFastaValidationResult {
  valid: boolean;
  errorMessage?: string;
  sequenceCount: number;
}

const BULK_FASTA_REGEX = /^[ARNDCQEGHILKMFPSTWYV:]+$/;
export const MIN_BULK_ENTRIES = 10;
const MAX_BULK_ENTRIES = 1000;
const MAX_BULK_CHAINS = 26;
const MAX_AA_LENGTH = 4000;

const BULK_MIN_ENTRIES_MESSAGE = `Minimum ${MIN_BULK_ENTRIES} predictions at once. Please use the Single Prediction workflow for individual predictions.`;

/**
 * Validates a multi-FASTA input for bulk protein structure prediction.
 * - Each entry must have a unique FASTA header.
 * - Sequences may contain the 20 canonical amino acids and ":" as a multimer chain delimiter.
 * - At least 10 and at most 1000 FASTA entries are allowed.
 * - Each entry must not exceed 4000 amino-acid characters (colons excluded from the count).
 * - Maximum of 26 chains (separated by :) per entry
 */
export function validateBulkFastaProtein(
  input: string
): BulkFastaValidationResult {
  const trimmed = input.trim();

  if (!trimmed) {
    return {
      valid: false,
      errorMessage: "At least one FASTA sequence is required",
      sequenceCount: 0,
    };
  }

  if (!trimmed.startsWith(">")) {
    return {
      valid: false,
      errorMessage:
        'Input must be in FASTA format: each entry needs a header line starting with ">".',
      sequenceCount: 0,
    };
  }

  const blocks = trimmed.split(/\n(?=>)/);

  if (blocks.length > MAX_BULK_ENTRIES) {
    return {
      valid: false,
      errorMessage: `Too many FASTA entries: ${blocks.length}. The maximum allowed is ${MAX_BULK_ENTRIES}`,
      sequenceCount: blocks.length,
    };
  }

  const headers = new Set<string>();

  for (const block of blocks) {
    const lines = block.split("\n");
    const headerLine = lines[0];

    if (!headerLine.startsWith(">")) {
      return {
        valid: false,
        errorMessage: 'Each FASTA entry must begin with a ">" header line.',
        sequenceCount: 0,
      };
    }

    const header = headerLine.slice(1).trim();

    if (!header) {
      return {
        valid: false,
        errorMessage:
          'FASTA header cannot be empty (the ">" line must contain text after it).',
        sequenceCount: 0,
      };
    }

    const id = fastaHeaderToId(header);

    if (!id.replace(/[._-]/g, "")) {
      return {
        valid: false,
        errorMessage: `FASTA header "${header}" must start with an ID containing letters or numbers`,
        sequenceCount: 0,
      };
    }

    if (headers.has(id)) {
      return {
        valid: false,
        errorMessage: `Duplicate sequence ID "${id}" (from header "${header}"). The first word of each header must be unique`,
        sequenceCount: 0,
      };
    }

    headers.add(id);

    const sequenceLines = lines.slice(1).map((l) => l.trim());
    const rawSequence = sequenceLines
      .filter((l) => l.length > 0)
      .join("")
      .toUpperCase();

    if (!rawSequence) {
      return {
        valid: false,
        errorMessage: `No sequence found for header "${header}"`,
        sequenceCount: 0,
      };
    }

    if (sequenceLines.some((l) => /\s/.test(l))) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" must not contain spaces`,
        sequenceCount: 0,
      };
    }

    if (!BULK_FASTA_REGEX.test(rawSequence)) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" contains invalid characters. Only canonical amino acids (ARNDCQEGHILKMFPSTWYV) and the ":" multimer delimiter are allowed`,
        sequenceCount: 0,
      };
    }

    if (/^:|:$|::/.test(rawSequence)) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" has invalid ":" placement. The colon must separate chains and cannot appear at the start, end, or consecutively (e.g. SEQUENCE1:SEQUENCE2)`,
        sequenceCount: 0,
      };
    }

    const nChains = rawSequence.split(":").filter((l) => l.length > 0).length;
    if (nChains > MAX_BULK_CHAINS) {
      return {
        valid: false,
        errorMessage: `Sequence for ${header} has too many chains. The maximum allowed is ${MAX_BULK_CHAINS}`,
        sequenceCount: 0,
      };
    }

    const aaLength = rawSequence.replace(/:/g, "").length;
    if (aaLength > MAX_AA_LENGTH) {
      return {
        valid: false,
        errorMessage: `Sequence for "${header}" has ${aaLength} amino-acid characters, exceeding the maximum of ${MAX_AA_LENGTH}`,
        sequenceCount: 0,
      };
    }
  }

  if (headers.size < MIN_BULK_ENTRIES) {
    return {
      valid: false,
      errorMessage: BULK_MIN_ENTRIES_MESSAGE,
      sequenceCount: headers.size,
    };
  }

  return { valid: true, sequenceCount: headers.size };
}

export function isValidSmiles(value: string): boolean {
  if (!value || /\s/.test(value)) {
    return false;
  }

  // OCL's SMILES parser accepts query-molecule extensions (e.g. "?" as an
  // any-atom wildcard) that aren't valid for a concrete ligand structure.
  if (!/^[A-Za-z0-9@+\-[\]()=#$\\/%.:*]+$/.test(value)) {
    return false;
  }

  // OCL's SMILES parser silently auto-closes unmatched opening
  // brackets/parens instead of throwing, so bracket balance is checked here.
  const stack: string[] = [];
  const pairs: Record<string, string> = {
    ")": "(",
    "]": "[",
  };

  for (const char of value) {
    if (char === "(" || char === "[") {
      stack.push(char);
    } else if (char === ")" || char === "]") {
      if (stack.pop() !== pairs[char]) {
        return false;
      }
    }
  }

  if (stack.length !== 0) {
    return false;
  }

  try {
    return Molecule.fromSmiles(value).getAllAtoms() > 0;
  } catch {
    return false;
  }
}
