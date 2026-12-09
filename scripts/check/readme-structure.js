// README.md と README.ja.md の構成を比べる。訳の中身は比べられないので、見出しのレベル、表の行数、箇条書きの数、リンク先だけを見る。

// もう片方の言語の README へのリンクは、英語版と日本語版で行き先が入れ替わるので同じものとして扱う
const OTHER_README = /^README(\.ja)?\.md$/;

/**
 * Markdown から、言語に左右されない構成を取り出す。コードブロックの中は数えない。
 * @param {string} markdown
 * @returns {{ headings: number[], tableRows: number, bullets: number, links: string[] }}
 */
export function readmeStructure(markdown) {
  const headings = [];
  let tableRows = 0;
  let bullets = 0;
  const links = [];
  let inCode = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const heading = /^(#{1,6})\s/.exec(line);
    if (heading) headings.push(heading[1].length);
    // 表の区切り行（|---|---|）は行として数えない
    if (/^\|/.test(line) && !/^\|[\s|:-]+\|?\s*$/.test(line)) tableRows++;
    if (/^\s*[*-]\s/.test(line)) bullets++;
    for (const match of line.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)[^)]*\)|<a\s[^>]*href="([^"]+)"/g)) {
      const url = match[1] ?? match[2];
      links.push(OTHER_README.test(url) ? "(other README)" : url);
    }
  }
  return { headings, tableRows, bullets, links };
}

/**
 * 2 つの README の構成の違いを、直し方が分かる文で返す。揃っていれば空の配列。
 * @param {string} en README.md の中身
 * @param {string} ja README.ja.md の中身
 * @returns {string[]}
 */
export function readmeDifferences(en, ja) {
  const a = readmeStructure(en);
  const b = readmeStructure(ja);
  const differences = [];
  const levels = (headings) => headings.map((level) => "#".repeat(level)).join(" ");
  if (levels(a.headings) !== levels(b.headings)) {
    differences.push(`見出しの並びが違う: README.md は ${levels(a.headings)}、README.ja.md は ${levels(b.headings)}`);
  }
  if (a.tableRows !== b.tableRows) {
    differences.push(`表の行数が違う: README.md は ${a.tableRows} 行、README.ja.md は ${b.tableRows} 行`);
  }
  if (a.bullets !== b.bullets) {
    differences.push(`箇条書きの数が違う: README.md は ${a.bullets} 個、README.ja.md は ${b.bullets} 個`);
  }
  if (a.links.join("\n") !== b.links.join("\n")) {
    const onlyIn = (x, y) => x.filter((url) => !y.includes(url));
    const missingJa = onlyIn(a.links, b.links);
    const missingEn = onlyIn(b.links, a.links);
    const detail = [
      missingJa.length ? `README.md にだけある: ${missingJa.join(", ")}` : "",
      missingEn.length ? `README.ja.md にだけある: ${missingEn.join(", ")}` : "",
    ].filter(Boolean);
    differences.push(`リンク先が違う${detail.length ? `（${detail.join("、")}）` : "（並び順が違う）"}`);
  }
  return differences;
}
