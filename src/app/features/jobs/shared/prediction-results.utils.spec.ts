import {
  MAX_PAE_SIZE,
  ResidueRef,
  ResultFileRef,
  artifactsForStructure,
  buildChainPairMatrix,
  buildChainSegments,
  buildResidueLookup,
  findChainwiseArtifact,
  findMetricArtifact,
  findMsaArtifact,
  findPaeArtifact,
  findStructureArtifact,
  parseChainPairScores,
  parseModelScores,
  parseMsaCoverage,
  parsePaeMatrix,
  parseSelectionToken,
  publishedModelRank,
  residueIndicesToTokens,
} from "./prediction-results.utils";

const file = (
  label: string,
  category = "stats_csv",
  key = `run-1/${label}`
): ResultFileRef => ({
  label,
  key,
  url: `https://s3.test/${key}?sig=1`,
  category,
});

describe("findStructureArtifact", () => {
  it("prefers mmCIF over PDB when a run emits both", () => {
    const artifact = findStructureArtifact([
      file("sample.pdb", "pdb"),
      file("sample.cif", "pdb"),
    ]);

    expect(artifact?.label).toBe("sample.cif");
    expect(artifact?.format).toBe("mmcif");
  });

  it("maps a .pdb file to the pdb format", () => {
    const artifact = findStructureArtifact([file("T1024.pdb", "pdb")]);

    expect(artifact?.format).toBe("pdb");
  });

  it("prefers a classified structure over a look-alike in another category", () => {
    const artifact = findStructureArtifact([
      file("uploaded_input.pdb", "settings"),
      file("prediction.pdb", "pdb"),
    ]);

    expect(artifact?.label).toBe("prediction.pdb");
  });

  it("returns null when no structure file is present", () => {
    expect(findStructureArtifact([file("report.html", "report")])).toBeNull();
  });
});

describe("findPaeArtifact", () => {
  it("matches the _pae_0.tsv naming", () => {
    expect(findPaeArtifact([file("T1024_pae_0.tsv")])?.label).toBe(
      "T1024_pae_0.tsv"
    );
  });

  it("matches the _0_pae.tsv naming", () => {
    expect(findPaeArtifact([file("T1024_0_pae.tsv")])?.label).toBe(
      "T1024_0_pae.tsv"
    );
  });

  it("picks model 0, which is the one in top_ranked_structures", () => {
    const artifact = findPaeArtifact([
      file("single-prediction-189aea08_3_pae.tsv"),
      file("single-prediction-189aea08_0_pae.tsv"),
      file("single-prediction-189aea08_1_pae.tsv"),
    ]);

    expect(artifact?.label).toBe("single-prediction-189aea08_0_pae.tsv");
  });

  it("uses the lowest available rank for tools that number models from 1", () => {
    const artifact = findPaeArtifact([
      file("colab-560_2_pae.tsv"),
      file("colab-560_1_pae.tsv"),
    ]);

    expect(artifact?.label).toBe("colab-560_1_pae.tsv");
  });

  it("does not offer a rank-two PAE alongside the top structure", () => {
    expect(findPaeArtifact([file("sample_2_pae.tsv")])).toBeNull();
  });

  it("rejects a later rank when the known zero-based output is missing model zero", () => {
    expect(findPaeArtifact([file("sample_1_pae.tsv")], 0)).toBeNull();
  });

  it("prefers an exact PAE suffix over a looser match", () => {
    const artifact = findPaeArtifact([
      file("summary_pae_stats.tsv"),
      file("T1024_0_pae.tsv"),
    ]);

    expect(artifact?.label).toBe("T1024_0_pae.tsv");
  });

  it("ignores non-TSV and non-PAE files", () => {
    expect(
      findPaeArtifact([file("T1024_pae_0.csv"), file("T1024_ptm.tsv")])
    ).toBeNull();
  });

  it("requires a PAE suffix even when the sample is named pae", () => {
    expect(
      findPaeArtifact([file("pae_ptm.tsv"), file("pae_boltz_msa.tsv")], 0)
    ).toBeNull();
  });

  it("does not mistake ipSAE scores for a PAE matrix", () => {
    expect(
      findPaeArtifact([
        file("test-ubq52-real_ipsae.tsv"),
        file("test-ubq52-real_chainwise_ipsae.tsv"),
        file("test-ubq52-real_plddt.tsv"),
      ])
    ).toBeNull();
  });

  it("still finds the PAE matrix alongside ipSAE files", () => {
    const artifact = findPaeArtifact([
      file("test-ubq52-real_ipsae.tsv"),
      file("test-ubq52-real_0_pae.tsv"),
    ]);

    expect(artifact?.label).toBe("test-ubq52-real_0_pae.tsv");
  });
});

describe("artifactsForStructure", () => {
  it("keeps metrics for the displayed prediction when different predictors or MSAs are present", () => {
    const model = findStructureArtifact([
      file(
        "sample_bz2_mmseqs.cif",
        "pdb",
        "run-1/top_ranked_structures/sample_bz2_mmseqs.cif"
      ),
    ]);
    const pae = file("sample_bz2_mmseqs_1_pae.tsv");
    const msa = file("sample_bz2_mmseqs_msa.tsv");
    const scores = file("sample_bz2_mmseqs_chainwise.tsv");
    expect(
      artifactsForStructure(
        [
          file("sample_af2_mmseqs_0_pae.tsv"),
          file("sample_bz2_byo_msa.tsv"),
          file("sample_bz2_byo_chainwise_iptm.tsv"),
          pae,
          msa,
          scores,
        ],
        model
      )
    ).toEqual([pae, msa, scores]);
    expect(publishedModelRank(model)).toBe(1);
  });

  it("recognizes the zero-based Boltz and AlphaFold2 legacy outputs", () => {
    for (const dir of [
      "boltz",
      "alphafold2/standard",
      "alphafold2/split_msa_prediction",
    ]) {
      const model = findStructureArtifact([
        file(
          "sample.pdb",
          "pdb",
          `run-1/${dir}/top_ranked_structures/sample.pdb`
        ),
      ]);
      expect(publishedModelRank(model)).toBe(0);
    }
  });
});

describe("findMetricArtifact", () => {
  it("finds the global pTM file", () => {
    expect(findMetricArtifact([file("T1024_ptm.tsv")], "ptm")?.label).toBe(
      "T1024_ptm.tsv"
    );
  });

  it("finds the global ipTM file", () => {
    expect(findMetricArtifact([file("T1024_iptm.tsv")], "iptm")?.label).toBe(
      "T1024_iptm.tsv"
    );
  });

  it("does not confuse ipTM for pTM", () => {
    expect(findMetricArtifact([file("T1024_iptm.tsv")], "ptm")).toBeNull();
  });

  it("ignores the per-chain-pair breakdowns", () => {
    expect(
      findMetricArtifact([file("T1024_chainwise_ptm.tsv")], "ptm")
    ).toBeNull();
    expect(
      findMetricArtifact([file("T1024_chainwise_iptm.tsv")], "iptm")
    ).toBeNull();
  });

  it("distinguishes global and chainwise files for a sample ending in chainwise", () => {
    const model = findStructureArtifact([
      file(
        "test_chainwise.cif",
        "pdb",
        "run-1/top_ranked_structures/test_chainwise.cif"
      ),
    ]);
    const global = file("test_chainwise_iptm.tsv");
    const perChain = file("test_chainwise_chainwise_iptm.tsv");
    expect(findMetricArtifact([perChain, global], "iptm", model)).toBe(global);
    expect(findChainwiseArtifact([global], "iptm", model)).toBeNull();
    expect(findChainwiseArtifact([global, perChain], "iptm", model)).toBe(
      perChain
    );
  });

  it("returns null when a monomer has no ipTM file", () => {
    expect(
      findMetricArtifact(
        [file("T1024_ptm.tsv"), file("T1024_plddt.tsv")],
        "iptm"
      )
    ).toBeNull();
  });
});

describe("parseModelScores", () => {
  it("reads the score for model 0", () => {
    expect(parseModelScores("0\t0.274\r\n").scoreForRank()).toBe(0.274);
  });

  it("prefers model 0 over later models", () => {
    expect(parseModelScores("1\t0.5\n0\t0.9\n2\t0.1").scoreForRank()).toBe(0.9);
  });

  it("takes rank one when a one-based score file is out of order", () => {
    expect(parseModelScores("2\t0.95\n1\t0.42").scoreForRank()).toBe(0.42);
  });

  it("does not substitute another model when the selected score is absent", () => {
    expect(parseModelScores("0\tn/a\n1\t0.91").scoreForRank()).toBeNull();
    expect(parseModelScores("0\t0.91").scoreForRank(1)).toBeNull();
    expect(parseModelScores("2\t0.91").scoreForRank()).toBeNull();
    expect(parseModelScores("0\t-1").scoreForRank()).toBeNull();
  });

  it("retains rank zero as evidence even when its confidence is unavailable", () => {
    const scores = parseModelScores("0\tn/a\n1\t0.91");
    expect(scores.topRank).toBe(0);
    expect(scores.scoreForRank()).toBeNull();
  });

  it("supports a legacy file containing one unranked score", () => {
    expect(parseModelScores("0.42\n").scoreForRank()).toBe(0.42);
  });

  it("returns null for empty or non-numeric content", () => {
    expect(parseModelScores("").scoreForRank()).toBeNull();
    expect(parseModelScores("n/a\n").scoreForRank()).toBeNull();
  });
});

describe("findMsaArtifact / findChainwiseArtifact", () => {
  it("finds the MSA matrix even with a tool name in the middle", () => {
    expect(findMsaArtifact([file("T1024_boltz_msa.tsv")])?.label).toBe(
      "T1024_boltz_msa.tsv"
    );
  });

  it("finds the chainwise ipSAE breakdown", () => {
    expect(
      findChainwiseArtifact([file("T1024_chainwise_ipsae.tsv")], "ipsae")?.label
    ).toBe("T1024_chainwise_ipsae.tsv");
  });

  it("recognizes ProteinFold's combined chainwise pTM and ipTM file", () => {
    expect(
      findChainwiseArtifact([file("sample_chainwise.tsv")], "iptm")?.label
    ).toBe("sample_chainwise.tsv");
  });

  it("does not treat the global ipSAE file as the chainwise one", () => {
    expect(
      findChainwiseArtifact([file("T1024_ipsae.tsv")], "ipsae")
    ).toBeNull();
  });
});

/** A display label such as "Structure PDB" leaves the filename on the key or URL. */
describe("artifact discovery from a display label", () => {
  const labelled = (
    label: string,
    filename: string,
    category = "stats_csv"
  ): ResultFileRef => ({
    label,
    key: `run-1/${filename}`,
    url: `https://cdn.test/${filename}`,
    category,
  });

  const urlOnly = (
    label: string,
    filename: string,
    category = "stats_csv"
  ): ResultFileRef => ({
    label,
    key: "opaque-key",
    url: `https://cdn.test/${filename}`,
    category,
  });

  it("finds the structure behind a display label", () => {
    const artifact = findStructureArtifact([
      labelled("Structure PDB", "struct.pdb", "pdb"),
    ]);

    expect(artifact?.format).toBe("pdb");
    expect(artifact?.label).toBe("Structure PDB");
  });

  it("finds the structure when only the URL carries the extension", () => {
    expect(
      findStructureArtifact([urlOnly("Predicted model", "model.cif", "pdb")])
        ?.format
    ).toBe("mmcif");
  });

  it("still prefers mmCIF when both are behind display labels", () => {
    const artifact = findStructureArtifact([
      labelled("Structure PDB", "struct.pdb", "pdb"),
      labelled("Structure mmCIF", "struct.cif", "pdb"),
    ]);

    expect(artifact?.format).toBe("mmcif");
  });

  it("finds the PAE matrix behind a display label", () => {
    expect(
      findPaeArtifact([labelled("PAE matrix", "T1024_pae_0.tsv")])?.label
    ).toBe("PAE matrix");
  });

  it("keeps ranking model 0 first behind display labels", () => {
    expect(
      findPaeArtifact([
        labelled("PAE matrix 2", "T1024_pae_2.tsv"),
        labelled("PAE matrix", "T1024_pae_0.tsv"),
      ])?.label
    ).toBe("PAE matrix");
  });

  it("finds the MSA and chainwise files behind display labels", () => {
    expect(
      findMsaArtifact([labelled("Alignment", "T1024_boltz_msa.tsv")])?.label
    ).toBe("Alignment");
    expect(
      findChainwiseArtifact(
        [labelled("Interface ipSAE", "T1024_chainwise_ipsae.tsv")],
        "ipsae"
      )?.label
    ).toBe("Interface ipSAE");
  });

  it("finds a global score behind a display label", () => {
    expect(
      findMetricArtifact([labelled("pTM", "T1024_ptm.tsv")], "ptm")?.label
    ).toBe("pTM");
  });

  it("does not accept a chainwise file as the global score, whatever the label", () => {
    expect(
      findMetricArtifact([labelled("ipTM", "T1024_chainwise_iptm.tsv")], "iptm")
    ).toBeNull();
  });

  it("ignores a label that is not a filename at all", () => {
    expect(
      findStructureArtifact([labelled("Results CSV", "results.csv")])
    ).toBeNull();
  });
});

describe("parseChainPairScores", () => {
  const text = "\t0\r\nA:B\t0.3912\r\nA:C\t0.1000\r\nA:D\t0.9000\r\n";

  it("skips the header row and sorts by score", () => {
    expect(parseChainPairScores(text)).toEqual([
      { pair: "A:D", value: 0.9 },
      { pair: "A:B", value: 0.3912 },
      { pair: "A:C", value: 0.1 },
    ]);
  });

  it("returns an empty list for a monomer with no pairs", () => {
    expect(parseChainPairScores("\t0\r\n")).toEqual([]);
  });

  it("mirrors unordered interfaces without overwriting a reported direction", () => {
    const unordered =
      "\t0\nA:A\t0.9\nA:B\t0.8\nA:C\t0.7\nC:A\t0.6\nA:D\t0.5\nD:A\tn/a";
    expect(parseChainPairScores(unordered, true)).toEqual([
      { pair: "A:A", value: 0.9 },
      { pair: "A:B", value: 0.8 },
      { pair: "B:A", value: 0.8 },
      { pair: "A:C", value: 0.7 },
      { pair: "C:A", value: 0.6 },
      { pair: "A:D", value: 0.5 },
    ]);
  });

  it("keeps a reported zero and skips blank or absent scores for the top model", () => {
    expect(
      parseChainPairScores("\t1\t0\nA:B\t0.42\t\nB:A\t0.20\nA:A\t0.90\t0")
    ).toEqual([{ pair: "A:A", value: 0 }]);
  });

  it("reads the top-ranked model from a multi-model file", () => {
    const colabfold =
      "\t1\t2\t3\t4\t5\r\nA:B\t0.8803\t0.8780\t0.8761\t0.8752\t0.8688\r\n";

    expect(parseChainPairScores(colabfold)).toEqual([
      { pair: "A:B", value: 0.8803 },
    ]);
  });

  it("picks the lowest model index whatever order the columns are in", () => {
    const shuffled = "\t3\t1\t2\r\nA:B\t0.30\t0.10\t0.20\r\n";

    expect(parseChainPairScores(shuffled)).toEqual([
      { pair: "A:B", value: 0.1 },
    ]);
  });

  it("uses only the chain scores for the displayed model", () => {
    const scores = "\t1\t0\nA:B\t0.8\t0.3\nB:A\t-1\t0.2";
    expect(parseChainPairScores(scores, false, 1)).toEqual([
      { pair: "A:B", value: 0.8 },
    ]);
    expect(parseChainPairScores("\t2\nA:B\t0.90", false, 1)).toEqual([]);
    expect(parseChainPairScores("A:B\t0.9\t0.2")).toEqual([]);
  });

  it("falls back to the first value column without a usable header", () => {
    expect(parseChainPairScores("A:B\t0.42\r\n")).toEqual([
      { pair: "A:B", value: 0.42 },
    ]);
  });

  it("keeps both directions of an asymmetric pair", () => {
    const boltz = "\t0\r\nA:B\t0.5003\r\nB:A\t0.6805\r\n";

    expect(parseChainPairScores(boltz)).toEqual([
      { pair: "B:A", value: 0.6805 },
      { pair: "A:B", value: 0.5003 },
    ]);
  });
});

describe("buildChainPairMatrix", () => {
  const scores = parseChainPairScores(
    "\t0\r\nA:B\t0.20\r\nA:C\t0.80\r\nB:C\t0.50\r\n"
  );

  it("leaves the reverse of a one-way pair blank", () => {
    const matrix = buildChainPairMatrix(scores);

    // ipSAE lists each pair once, so the lower triangle is not inferred.
    expect(matrix.chains).toEqual(["A", "B", "C"]);
    expect(matrix.rows).toEqual([
      [null, 0.2, 0.8],
      [null, null, 0.5],
      [null, null, null],
    ]);
  });

  it("keeps each direction when the file lists both", () => {
    const matrix = buildChainPairMatrix(
      parseChainPairScores("\t0\r\nA:B\t0.5003\r\nB:A\t0.6805\r\n")
    );

    expect(matrix.rows).toEqual([
      [null, 0.5003],
      [0.6805, null],
    ]);
  });

  it("mixes a two-way pair with a one-way one", () => {
    const matrix = buildChainPairMatrix(
      parseChainPairScores("\t0\r\nA:B\t0.10\r\nB:A\t0.90\r\nA:C\t0.50\r\n")
    );

    expect(matrix.rows[0][1]).toBe(0.1);
    expect(matrix.rows[1][0]).toBe(0.9);
    expect(matrix.rows[0][2]).toBe(0.5);
    expect(matrix.rows[2][0]).toBeNull();
  });

  it("leaves the diagonal empty", () => {
    const matrix = buildChainPairMatrix(scores);

    matrix.chains.forEach((_, index) => {
      expect(matrix.rows[index][index]).toBeNull();
    });
  });

  it("leaves a missing pair empty rather than zero", () => {
    const matrix = buildChainPairMatrix(
      parseChainPairScores("A:B\t0.2\nC:D\t0.4")
    );

    expect(matrix.chains).toEqual(["A", "B", "C", "D"]);
    expect(matrix.rows[0][2]).toBeNull();
  });

  it("orders uppercase chains before lowercase ones", () => {
    const matrix = buildChainPairMatrix(
      parseChainPairScores("B:a\t0.1\nA:b\t0.2")
    );

    expect(matrix.chains).toEqual(["A", "B", "a", "b"]);
  });

  it("covers every chain the file mentions", () => {
    const matrix = buildChainPairMatrix(scores);

    expect(matrix.chains.length).toBe(3);
    expect(matrix.rows.length).toBe(3);
    expect(matrix.rows.every((row) => row.length === 3)).toBeTrue();
  });

  it("returns an empty matrix for a monomer", () => {
    const matrix = buildChainPairMatrix([]);

    expect(matrix.chains).toEqual([]);
    expect(matrix.rows).toEqual([]);
  });
});

describe("parseMsaCoverage", () => {
  // 21 is the gap token; 3 sequences over 4 positions.
  const text = "1\t2\t3\t4\n1\t2\t21\t21\n21\t21\t3\t4\n";

  it("counts coverage per position over every sequence", () => {
    const coverage = parseMsaCoverage(text);

    expect(coverage.totalSequences).toBe(3);
    expect(coverage.length).toBe(4);
    expect(Array.from(coverage.perPosition)).toEqual([2, 2, 2, 2]);
  });

  it("marks where each sequence aligns", () => {
    const coverage = parseMsaCoverage(text);

    // The query stays first; both partial rows match half of the full width.
    expect(Array.from(coverage.covered)).toEqual([
      1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1,
    ]);
  });

  it("orders sequences most similar to the query first", () => {
    // Row 1 matches the query at 1 of 2 aligned positions; row 2 matches both.
    const coverage = parseMsaCoverage("1\t2\n1\t5\n1\t2\n");

    expect(Array.from(coverage.identity)).toEqual([1, 1, 0.5]);
    expect(coverage.sequences).toBe(3);
  });

  it("computes identity on the collapsed alignment and expands verified chain copies", () => {
    const coverage = parseMsaCoverage(
      "#spans\t2,1,2\t0,1,0\n0\t1\t2\n0\t21\t2\n21\t21\t2"
    );
    expect(coverage.query).toBe("ACDAC");
    expect(coverage.totalSequences).toBe(3);
    expect(Array.from(coverage.perPosition)).toEqual([2, 1, 3, 2, 1]);
    expect(coverage.identity[1]).toBeCloseTo(2 / 3);
    expect(Array.from(coverage.covered.slice(5, 10))).toEqual([1, 0, 1, 1, 0]);
  });

  it("rejects spans that do not account for all source columns", () => {
    expect(() => parseMsaCoverage("#spans\t2,2\t0,0\n0\t1\t2")).toThrowError(
      /chain spans/
    );
  });

  it("handles CRLF and a missing trailing newline", () => {
    const coverage = parseMsaCoverage("1\t2\r\n21\t2");

    expect(coverage.totalSequences).toBe(2);
    expect(Array.from(coverage.perPosition)).toEqual([1, 2]);
  });

  it("rejects an empty alignment", () => {
    expect(() => parseMsaCoverage("")).toThrowError(/empty/);
  });
});

describe("parsePaeMatrix", () => {
  it("rejects negative values because aligned errors are distances", () => {
    expect(() => parsePaeMatrix("0\t-1\n3\t0")).toThrowError(/negative/);
  });

  it("reads the quoted token chain order written by ProteinFold", () => {
    const matrix = parsePaeMatrix(
      '# token_chains\t"[[""B"", 1], [""A"", 1]]"\n0\t2\n3\t0'
    );
    expect(matrix.chainSegments).toEqual([
      { chain: "B", start: 0, end: 0 },
      { chain: "A", start: 1, end: 1 },
    ]);
    expect(Array.from(matrix.values)).toEqual([0, 2, 3, 0]);
  });

  it("rejects an incorrect PAE token count in the header", () => {
    expect(() =>
      parsePaeMatrix('# token_chains\t[["A", 1]]\n0\t1\n2\t0')
    ).toThrowError(/chain metadata/);
  });

  it("parses a tab separated square matrix", () => {
    const matrix = parsePaeMatrix("0\t1.5\n2.5\t0\n");

    expect(matrix.size).toBe(2);
    expect(Array.from(matrix.values)).toEqual([0, 1.5, 2.5, 0]);
    expect(matrix.min).toBe(0);
    expect(matrix.max).toBe(2.5);
    expect(matrix.mean).toBe(1);
  });

  it("parses CRLF line endings", () => {
    const matrix = parsePaeMatrix("0\t1.5\r\n2.5\t0\r\n");

    expect(matrix.size).toBe(2);
    expect(Array.from(matrix.values)).toEqual([0, 1.5, 2.5, 0]);
  });

  it("parses CRLF with an index column", () => {
    const matrix = parsePaeMatrix("0\t0\t4\r\n1\t4\t0\r\n");

    expect(matrix.size).toBe(2);
    expect(Array.from(matrix.values)).toEqual([0, 4, 4, 0]);
  });

  it("ignores blank lines between rows", () => {
    const matrix = parsePaeMatrix("0\t2\n\n2\t0\n");

    expect(matrix.size).toBe(2);
    expect(matrix.max).toBe(2);
  });

  it("skips a non-numeric header row", () => {
    const matrix = parsePaeMatrix("res1\tres2\n0\t3\n3\t0");

    expect(matrix.size).toBe(2);
    expect(matrix.max).toBe(3);
  });

  it("keeps a first column that only looks like a row index", () => {
    // 0, 1, 2, ... is plausible real data in column 0, so the row count is what
    // tells it from an index column. Guessing wrong drops a residue silently.
    const matrix = parsePaeMatrix("0\t1\t2\n1\t0\t3\n2\t3\t0");

    expect(matrix.size).toBe(3);
    expect(Array.from(matrix.values)).toEqual([0, 1, 2, 1, 0, 3, 2, 3, 0]);
  });

  it("drops a leading index column", () => {
    const matrix = parsePaeMatrix("1\t0\t4\n2\t4\t0");

    expect(matrix.size).toBe(2);
    expect(Array.from(matrix.values)).toEqual([0, 4, 4, 0]);
    expect(matrix.mean).toBe(2);
  });

  it("accepts comma separated values", () => {
    expect(parsePaeMatrix("0,2\n2,0").size).toBe(2);
  });

  it("accepts whitespace separated values", () => {
    expect(parsePaeMatrix("0 2\n2 0").size).toBe(2);
  });

  it("rejects an empty file", () => {
    expect(() => parsePaeMatrix("  \n\n")).toThrowError(
      /PAE file is empty|no data rows/
    );
  });

  it("rejects a non-square matrix whose extra column is not a row index", () => {
    expect(() => parsePaeMatrix("5\t1\t2\n1\t0\t3")).toThrowError(/not square/);
  });

  it("rejects a matrix that is wider than it is tall by more than an index", () => {
    expect(() => parsePaeMatrix("0\t1\t2\t3\n1\t0\t3\t4")).toThrowError(
      /not square/
    );
  });

  it("rejects a ragged matrix", () => {
    expect(() => parsePaeMatrix("0\t1\n1")).toThrowError(/Row 2/);
  });

  it("rejects an index column that stops counting its rows", () => {
    // Starts at 0 like a real index, so the shape check accepts it, and the
    // per-row verification is what catches it.
    expect(() => parsePaeMatrix("0\t0\t1\n5\t1\t0")).toThrowError(
      /index column/
    );
  });

  it("reports a wide matrix whose first column is not an index as non-square", () => {
    expect(() => parsePaeMatrix("7\t0\t1\n9\t1\t0")).toThrowError(/not square/);
  });

  it("rejects non-numeric data", () => {
    expect(() => parsePaeMatrix("0\t1\nn/a\t0")).toThrowError(/non-numeric/);
  });

  it("parses a large matrix without allocating per-value strings", () => {
    // ~7 MB of text and a million values, and the real files are larger — this
    // guards the single-pass scan against regressing to a split-based parse.
    const size = 1000;
    const row = new Array(size).fill("12.34").join("\t");
    const text = new Array(size).fill(row).join("\n");

    const started = performance.now();
    const matrix = parsePaeMatrix(text);
    const elapsed = performance.now() - started;

    expect(matrix.size).toBe(size);
    expect(matrix.values.length).toBe(size * size);
    expect(matrix.min).toBeCloseTo(12.34, 2);
    expect(elapsed).toBeLessThan(2000);
  });

  it("refuses a matrix larger than the render limit", () => {
    const size = MAX_PAE_SIZE + 1;
    const row = new Array(size).fill("0").join("\t");
    const text = new Array(size).fill(row).join("\n");

    expect(() => parsePaeMatrix(text)).toThrowError(/too large/);
  });
});

describe("residue index helpers", () => {
  const residues: ResidueRef[] = [
    { chain: "A", seq: 1 },
    { chain: "A", seq: 2 },
    { chain: "A", seq: 3 },
    { chain: "B", seq: 10 },
    { chain: "B", seq: 11 },
  ];

  it("groups residues into contiguous chain segments", () => {
    expect(buildChainSegments(residues)).toEqual([
      { chain: "A", start: 0, end: 2 },
      { chain: "B", start: 3, end: 4 },
    ]);
  });

  it("builds a token to index lookup", () => {
    expect(buildResidueLookup(residues).get("B11")).toEqual([4]);
  });

  it("maps a ligand residue to every one of its atom tokens", () => {
    const withLigand: ResidueRef[] = [
      { chain: "A", seq: 1 },
      { chain: "B", seq: 1, atom: "PA" },
      { chain: "B", seq: 1, atom: "O1A" },
      { chain: "B", seq: 1, atom: "O2A" },
    ];

    expect(buildResidueLookup(withLigand).get("B1")).toEqual([1, 2, 3]);
  });

  it("collapses a ligand's atom tokens back to one residue token", () => {
    const withLigand: ResidueRef[] = [
      { chain: "A", seq: 1 },
      { chain: "B", seq: 1, atom: "PA" },
      { chain: "B", seq: 1, atom: "O1A" },
      { chain: "B", seq: 1, atom: "O2A" },
    ];

    expect(residueIndicesToTokens([1, 2, 3], withLigand)).toEqual(["B1"]);
    expect(residueIndicesToTokens([0, 1, 2, 3], withLigand)).toEqual([
      "A1",
      "B1",
    ]);
  });

  it("collapses consecutive indices into range tokens", () => {
    expect(residueIndicesToTokens([0, 1, 2, 4], residues)).toEqual([
      "A1-A3",
      "B11",
    ]);
  });

  it("does not merge a range across a chain boundary", () => {
    expect(residueIndicesToTokens([2, 3], residues)).toEqual(["A3", "B10"]);
  });

  it("ignores indices outside the residue list", () => {
    expect(residueIndicesToTokens([0, 99], residues)).toEqual(["A1"]);
  });

  it("keeps digit-bearing and punctuated author chain IDs distinct through the viewer", () => {
    const residues = [
      { chain: "A", seq: 12 },
      { chain: "A1", seq: 2 },
      { chain: "A1", seq: 3 },
      { chain: "2", seq: -1 },
      { chain: "B,C", seq: 1 },
    ];
    const lookup = buildResidueLookup(residues);
    expect(lookup.get("A12")).toEqual([0]);
    expect(lookup.get("A1:2")).toEqual([1]);
    const tokens = residueIndicesToTokens([1, 2, 3, 4], residues);
    expect(tokens.map(parseSelectionToken)).toEqual([
      { chain: "A1", resStart: 2, resEnd: 3 },
      { chain: "2", resStart: -1, resEnd: -1 },
      { chain: "B,C", resStart: 1, resEnd: 1 },
    ]);
    expect(parseSelectionToken("%:1")).toBeNull();
  });
});
