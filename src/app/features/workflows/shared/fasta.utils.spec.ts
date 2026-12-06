import {
  lookupCcdCompound,
  CCD_COMPOUNDS,
  fastaHeaderToId,
  isValidSmiles,
  normalizeSequencePaste,
  parseMultiFasta,
  validateBulkFastaProtein,
  validateDnaSequence,
  validateFastaHeader,
  validateMultiFastaProtein,
  validateProteinSequence,
  validateRnaSequence,
  validateUniqueHeadersAcrossInputs,
} from "./fasta.utils";

describe("fasta.utils", () => {
  describe("normalizeSequencePaste", () => {
    it("strips whitespace and newlines", () => {
      expect(normalizeSequencePaste("MAHQ\nLLIG KG")).toBe("MAHQLLIGKG");
    });

    it("drops FASTA header lines before stripping whitespace", () => {
      const pasted =
        ">YP_026261.1 DUF2233 domain-containing protein YigE\nMAHQLLIGKGMITLNLK\nRIFLALTLLPLFAVAADD";
      expect(normalizeSequencePaste(pasted)).toBe(
        "MAHQLLIGKGMITLNLKRIFLALTLLPLFAVAADD"
      );
    });

    it("drops multiple header lines from a multi-record paste", () => {
      expect(normalizeSequencePaste(">a\nAAA\n>b\nCCC")).toBe("AAACCC");
    });
  });

  describe("validateFastaHeader", () => {
    it("accepts a simple name", () => {
      expect(validateFastaHeader("seq1")).toEqual({ valid: true });
    });

    it("rejects an empty name", () => {
      expect(validateFastaHeader("   ")).toEqual({
        valid: false,
        errorMessage: "Sequence name is required",
      });
    });

    it("rejects names containing spaces", () => {
      expect(validateFastaHeader("seq 1")).toEqual({
        valid: false,
        errorMessage: "Sequence name must not contain spaces",
      });
    });

    it("rejects names containing underscores", () => {
      expect(validateFastaHeader("seq_1")).toEqual({
        valid: false,
        errorMessage: "Sequence name must not contain underscores",
      });
    });

    it("rejects a name that duplicates an existing name", () => {
      expect(validateFastaHeader("seq1", ["seq1", "seq2"])).toEqual({
        valid: false,
        errorMessage: "Sequence name must be unique",
      });
    });

    it("trims surrounding whitespace before validating", () => {
      expect(validateFastaHeader("  seq1  ")).toEqual({ valid: true });
    });
  });

  describe("validateProteinSequence", () => {
    it("accepts valid protein characters", () => {
      expect(validateProteinSequence("MKT AYI").valid).toBe(true);
    });

    it("rejects empty protein input", () => {
      expect(validateProteinSequence(" \n\t ")).toEqual({
        valid: false,
        errorMessage: "Protein sequence is required",
      });
    });

    it("rejects invalid protein characters", () => {
      expect(validateProteinSequence("ATG123")).toEqual({
        valid: false,
        errorMessage:
          "Protein sequence must contain only the 20 canonical amino acid letters",
      });
    });
  });

  describe("validateDnaSequence", () => {
    it("accepts valid DNA characters", () => {
      expect(validateDnaSequence("ATGC")).toEqual({ valid: true });
    });

    it("rejects empty DNA input", () => {
      expect(validateDnaSequence("")).toEqual({
        valid: false,
        errorMessage: "DNA sequence is required",
      });
    });

    it("rejects invalid DNA characters", () => {
      expect(validateDnaSequence("AUGC")).toEqual({
        valid: false,
        errorMessage:
          "DNA sequence must use valid DNA characters only (A, T, G, C)",
      });
    });
  });

  describe("validateRnaSequence", () => {
    it("accepts valid RNA characters", () => {
      expect(validateRnaSequence("AUGC")).toEqual({ valid: true });
    });

    it("rejects empty RNA input", () => {
      expect(validateRnaSequence("")).toEqual({
        valid: false,
        errorMessage: "RNA sequence is required",
      });
    });

    it("rejects invalid RNA characters", () => {
      expect(validateRnaSequence("ATGC")).toEqual({
        valid: false,
        errorMessage:
          "RNA sequence must use valid RNA characters only (A, U, G, C)",
      });
    });
  });

  describe("lookupCcdCompound", () => {
    it("returns the compound name for a known code", () => {
      expect(lookupCcdCompound("ATP")).toEqual({
        valid: true,
        name: "Adenosine triphosphate",
      });
    });

    it("normalizes the code to uppercase before lookup", () => {
      expect(lookupCcdCompound("atp")).toEqual({
        valid: true,
        name: "Adenosine triphosphate",
      });
    });

    it("returns an error for an unsupported code", () => {
      expect(lookupCcdCompound("XYZ")).toEqual({
        valid: false,
        errorMessage: '"XYZ" is not in the supported CCD list',
      });
    });

    it("returns valid=true for every supported CCD code", () => {
      Object.entries(CCD_COMPOUNDS).forEach(([code, name]) => {
        expect(lookupCcdCompound(code)).withContext(code).toEqual({
          valid: true,
          name,
        });
      });
    });

    it("rejects invalid CCD formats", () => {
      expect(lookupCcdCompound("AT!")).toEqual({
        valid: false,
        errorMessage:
          "Ligand CCD code must be 1–5 alphanumeric characters (e.g. ATP, HEM)",
      });
    });

    it("rejects codes longer than 5 characters", () => {
      expect(lookupCcdCompound("TOOLONG").valid).toBe(false);
    });

    it("trims whitespace before lookup", () => {
      expect(lookupCcdCompound("  HEM  ")).toEqual({
        valid: true,
        name: "Heme",
      });
    });
  });

  describe("isValidSmiles", () => {
    it("accepts a simple molecule", () => {
      expect(isValidSmiles("CCO")).toBe(true);
    });

    it("accepts caffeine SMILES", () => {
      expect(isValidSmiles("Cn1cnc2c1c(=O)n(c(=O)n2C)C")).toBe(true);
    });

    it("accepts SMILES with ring closures and branches", () => {
      expect(isValidSmiles("C1=CC=CC=C1")).toBe(true); // benzene
    });

    it("accepts SMILES with square-bracket atoms", () => {
      expect(isValidSmiles("[NH4+]")).toBe(true);
    });

    it("accepts SMILES with charges and isotopes", () => {
      expect(isValidSmiles("[13CH4]")).toBe(true);
    });

    it("rejects empty string", () => {
      expect(isValidSmiles("")).toBe(false);
    });

    it("rejects strings containing whitespace", () => {
      expect(isValidSmiles("CC O")).toBe(false);
      expect(isValidSmiles("CC\tO")).toBe(false);
    });

    it("rejects strings with no letter characters", () => {
      expect(isValidSmiles("123")).toBe(false);
    });

    it("rejects characters outside the allowed set", () => {
      expect(isValidSmiles("CC!O")).toBe(false);
      expect(isValidSmiles("CC{O}")).toBe(false);
    });

    it("rejects mismatched parentheses", () => {
      expect(isValidSmiles("C(C")).toBe(false);
      expect(isValidSmiles("C)C")).toBe(false);
    });

    it("rejects mismatched square brackets", () => {
      expect(isValidSmiles("[NH4")).toBe(false);
      expect(isValidSmiles("NH4]")).toBe(false);
    });

    it("rejects strings that OCL's parser cannot resolve into a molecule", () => {
      expect(isValidSmiles("C1CC")).toBe(false);
    });

    it("rejects mismatched mixed brackets", () => {
      expect(isValidSmiles("C([NH4)")).toBe(false);
    });
  });

  describe("validateMultiFastaProtein", () => {
    it("rejects empty input", () => {
      expect(validateMultiFastaProtein("")).toEqual({
        valid: false,
        errorMessage: "At least one FASTA sequence is required",
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("rejects whitespace-only input", () => {
      expect(validateMultiFastaProtein("  \n  ")).toEqual({
        valid: false,
        errorMessage: "At least one FASTA sequence is required",
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("rejects input without a FASTA header", () => {
      expect(validateMultiFastaProtein("MKTAYIAK")).toEqual({
        valid: false,
        errorMessage:
          'Input must be in FASTA format: each entry needs a header line starting with ">".',
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("rejects an entry with an empty header", () => {
      expect(validateMultiFastaProtein(">\nMKTAYIAK")).toEqual({
        valid: false,
        errorMessage:
          'FASTA header cannot be empty (the ">" line must contain text after it).',
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("rejects an entry with no sequence after the header", () => {
      expect(validateMultiFastaProtein(">seq1\n")).toEqual({
        valid: false,
        errorMessage: 'No sequence found for header "seq1"',
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("rejects non-canonical amino acid characters", () => {
      const result = validateMultiFastaProtein(">seq1\nMKTBBBIAK");
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('"seq1"');
      expect(result.errorMessage).toContain("ARNDCQEGHILKMFPSTWYV");
    });

    it("rejects duplicate headers within the same input", () => {
      const result = validateMultiFastaProtein(
        ">seq1\nMKTAYIAK\n>seq1\nACDEFGHIK"
      );
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('Duplicate sequence ID "seq1"');
    });

    it("accepts a single valid entry", () => {
      expect(validateMultiFastaProtein(">seq1\nMKTAYIAK")).toEqual({
        valid: true,
        sequenceCount: 1,
        sequenceLengths: [8],
      });
    });

    it("returns the count and lengths of multiple valid entries in input order", () => {
      expect(
        validateMultiFastaProtein(">seq1\nMKTAYIAK\n>seq2\nACDEFGHIK")
      ).toEqual({ valid: true, sequenceCount: 2, sequenceLengths: [8, 9] });
    });

    it("accepts multiline sequences by joining continuation lines", () => {
      expect(validateMultiFastaProtein(">seq1\nMKTAY\nIAK")).toEqual({
        valid: true,
        sequenceCount: 1,
        sequenceLengths: [8],
      });
    });

    it("normalises sequence to uppercase before validation", () => {
      expect(validateMultiFastaProtein(">seq1\nmktayiak")).toEqual({
        valid: true,
        sequenceCount: 1,
        sequenceLengths: [8],
      });
    });

    it("rejects spaces within sequence content", () => {
      expect(validateMultiFastaProtein(">seq1\nACD EFG HIK LMN")).toEqual({
        valid: false,
        errorMessage: 'Sequence for "seq1" must not contain spaces',
        sequenceCount: 0,
        sequenceLengths: [],
      });
    });

    it("accepts entry where only leading/trailing spaces surround the header and sequence lines", () => {
      expect(validateMultiFastaProtein("    >seq1\n    ACDEFGHIKLMN")).toEqual({
        valid: true,
        sequenceCount: 1,
        sequenceLengths: [12],
      });
    });

    it("ignores leading and trailing whitespace around the whole input", () => {
      expect(validateMultiFastaProtein("  \n>seq1\nMKTAYIAK\n  ")).toEqual({
        valid: true,
        sequenceCount: 1,
        sequenceLengths: [8],
      });
    });
  });

  describe("validateBulkFastaProtein", () => {
    it("rejects empty input", () => {
      expect(validateBulkFastaProtein("")).toEqual({
        valid: false,
        errorMessage: "At least one FASTA sequence is required",
        sequenceCount: 0,
      });
    });

    it("rejects input without a FASTA header", () => {
      expect(validateBulkFastaProtein("MKTAYIAK")).toEqual({
        valid: false,
        errorMessage:
          'Input must be in FASTA format: each entry needs a header line starting with ">".',
        sequenceCount: 0,
      });
    });

    it("rejects an entry with an empty header", () => {
      expect(validateBulkFastaProtein(">\nMKTAYIAK")).toEqual({
        valid: false,
        errorMessage:
          'FASTA header cannot be empty (the ">" line must contain text after it).',
        sequenceCount: 0,
      });
    });

    it("rejects duplicate headers within the same input", () => {
      const result = validateBulkFastaProtein(
        ">seq1\nMKTAYIAK\n>seq1\nACDEFGHIK"
      );
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('Duplicate sequence ID "seq1"');
    });

    it("rejects an entry with no sequence after the header", () => {
      expect(validateBulkFastaProtein(">seq1\n")).toEqual({
        valid: false,
        errorMessage: 'No sequence found for header "seq1"',
        sequenceCount: 0,
      });
    });

    it("rejects spaces within sequence content", () => {
      expect(validateBulkFastaProtein(">seq1\nACD EFG HIK LMN")).toEqual({
        valid: false,
        errorMessage: 'Sequence for "seq1" must not contain spaces',
        sequenceCount: 0,
      });
    });

    it("rejects non-canonical amino acid characters", () => {
      const result = validateBulkFastaProtein(">seq1\nMKTBBBIAK");
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('"seq1"');
      expect(result.errorMessage).toContain("ARNDCQEGHILKMFPSTWYV");
    });

    it("rejects invalid ':' chain-delimiter placement", () => {
      const result = validateBulkFastaProtein(">seq1\n:MKTAYIAK");
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('invalid ":" placement');
    });

    it("rejects entries with more than 26 chains", () => {
      const result = validateBulkFastaProtein(">seq1\nACD" + ":ACD".repeat(26));
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain("has too many chains");
    });

    it("accepts 4000 amino acids per entry, excluding chain delimiters", () => {
      for (const sequence of [
        "A".repeat(4000),
        `${"A".repeat(2000)}:${"A".repeat(2000)}`,
      ]) {
        const fasta = Array.from(
          { length: 10 },
          (_, i) => `>seq${i}\n${sequence}`
        ).join("\n");
        expect(validateBulkFastaProtein(fasta)).toEqual({
          valid: true,
          sequenceCount: 10,
        });
      }
    });

    it("rejects entries exceeding 4000 amino acids across all chains", () => {
      for (const sequence of [
        "A".repeat(4001),
        `${"A".repeat(2000)}:${"A".repeat(2001)}`,
      ]) {
        const result = validateBulkFastaProtein(`>seq1\n${sequence}`);
        expect(result.valid).toBe(false);
        expect(result.errorMessage).toContain("exceeding the maximum of 4000");
      }
    });

    it("rejects fewer than 10 entries", () => {
      const result = validateBulkFastaProtein(
        ">seq1\nMKTAYIAK\n>seq2\nACDEFGHIK"
      );
      expect(result).toEqual({
        valid: false,
        errorMessage:
          "Minimum 10 predictions at once. Please use the Single Prediction workflow for individual predictions.",
        sequenceCount: 2,
      });
    });

    it("accepts exactly 10 valid entries", () => {
      const fasta = Array.from(
        { length: 10 },
        (_, i) => `>seq${i}\nMKTAYIAK`
      ).join("\n");
      expect(validateBulkFastaProtein(fasta)).toEqual({
        valid: true,
        sequenceCount: 10,
      });
    });

    it("accepts multiple valid entries with a multimer chain delimiter", () => {
      const entries = Array.from(
        { length: 9 },
        (_, i) => `>seq${i}\nACDEFGHIK`
      );
      entries.push(">seq9\nMKTAYIAK:ACDEFGHIK");
      expect(validateBulkFastaProtein(entries.join("\n"))).toEqual({
        valid: true,
        sequenceCount: 10,
      });
    });
  });

  describe("validateUniqueHeadersAcrossInputs", () => {
    it("returns valid when all headers are unique across both inputs", () => {
      expect(
        validateUniqueHeadersAcrossInputs(
          ">query1\nMKTAYIAK",
          ">target1\nACDEFGHIK"
        )
      ).toEqual({ valid: true });
    });

    it("returns invalid when a header appears in both inputs", () => {
      const result = validateUniqueHeadersAcrossInputs(
        ">seq1\nMKTAYIAK",
        ">seq1\nACDEFGHIK"
      );
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('"seq1"');
    });

    it("reports multiple duplicate headers", () => {
      const result = validateUniqueHeadersAcrossInputs(
        ">seq1\nMKTAYIAK\n>seq2\nACDEFGHIK",
        ">seq1\nMKTAYIAK\n>seq2\nACDEFGHIK"
      );
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('"seq1"');
      expect(result.errorMessage).toContain('"seq2"');
    });

    it("returns valid when inputs have no overlapping headers", () => {
      expect(
        validateUniqueHeadersAcrossInputs(
          ">a\nMKT\n>b\nACDE",
          ">c\nMKT\n>d\nACDE"
        )
      ).toEqual({ valid: true });
    });
  });

  describe("parseMultiFasta", () => {
    it("parses a single entry", () => {
      expect(parseMultiFasta(">seq1\nMKTAYIAK")).toEqual([
        { id: "seq1", header: "seq1", sequence: "MKTAYIAK" },
      ]);
    });

    it("parses multiple entries", () => {
      expect(parseMultiFasta(">seq1\nMKTAYIAK\n>seq2\nACDEFGHIK")).toEqual([
        { id: "seq1", header: "seq1", sequence: "MKTAYIAK" },
        { id: "seq2", header: "seq2", sequence: "ACDEFGHIK" },
      ]);
    });

    it("normalises sequence to uppercase and strips internal whitespace", () => {
      expect(parseMultiFasta(">seq1\nmkt ayiak")).toEqual([
        { id: "seq1", header: "seq1", sequence: "MKTAYIAK" },
      ]);
    });

    it("joins multiline sequence content into one string", () => {
      expect(parseMultiFasta(">seq1\nMKTAY\nIAK")).toEqual([
        { id: "seq1", header: "seq1", sequence: "MKTAYIAK" },
      ]);
    });

    it("trims whitespace from header text", () => {
      expect(parseMultiFasta(">  seq1  \nMKTAYIAK")).toEqual([
        { id: "seq1", header: "seq1", sequence: "MKTAYIAK" },
      ]);
    });
  });

  describe("fastaHeaderToId", () => {
    it("uses the first token of an NCBI-style header", () => {
      expect(
        fastaHeaderToId(
          "NP_414544.1 homoserine kinase [Escherichia coli str. K-12 substr. MG1655]"
        )
      ).toBe("NP_414544.1");
    });

    it("replaces glob/shell-unsafe characters", () => {
      expect(fastaHeaderToId("sp|P69905|HBA_HUMAN Hemoglobin")).toBe(
        "sp_P69905_HBA_HUMAN"
      );
      expect(fastaHeaderToId("seq[1]*?")).toBe("seq_1_");
    });

    it("parseMultiFasta exposes the safe id alongside the header", () => {
      const [entry] = parseMultiFasta(
        ">NP_414542.1 thr operon leader peptide [Escherichia coli]\nMKR"
      );
      expect(entry.id).toBe("NP_414542.1");
      expect(entry.header).toBe(
        "NP_414542.1 thr operon leader peptide [Escherichia coli]"
      );
    });

    it("rejects headers whose first word collides after deriving the id", () => {
      const result = validateMultiFastaProtein(
        ">NP_1 kinase\nMKR\n>NP_1 other description\nMKR"
      );
      expect(result.valid).toBe(false);
      expect(result.errorMessage).toContain('Duplicate sequence ID "NP_1"');
    });
  });
});
