/*
 * Lists Thai interface text that has no English in src/i18n/en.json yet.
 *
 *   node scripts/i18n/find-untranslated.mjs
 *
 * Add each line to en.json as "Thai": "English", keeping {0}, {1} as they are.
 * Until then the English display simply shows that text in Thai. The operations
 * console, legal documents and news prompts are Thai on purpose and left out.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const THAI = /[\u0E01-\u0E3A\u0E40-\u0E5B]/;
const SKIP = /admin|[\\/]ops[\\/]|legal[\\/]documents|news[\\/]ingest|banned-copy|src[\\/]test|i18n|translation[\\/]|\.test\./;
const dictionary = JSON.parse(readFileSync('src/i18n/en.json', 'utf8'));
const ENTITIES = { amp: '&', quot: '"', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', nbsp: ' ', lt: '<', gt: '>', apos: "'" };
const missing = new Map();

function note(text, file) {
  const key = text.replace(/&(\w+);/g, (whole, name) => ENTITIES[name] ?? whole).replace(/\s+/g, ' ').trim();
  if (THAI.test(key) && !(key in dictionary) && !key.startsWith('/')) missing.set(key, file);
}

function scan(file) {
  const source = readFileSync(file, 'utf8');
  if (!THAI.test(source)) return;
  const visit = (node) => {
    if (ts.isJsxText(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) note(node.text, file);
    else if (ts.isTemplateExpression(node)) {
      note(node.head.text + node.templateSpans.map((span, index) => `{${index}}${span.literal.text}`).join(''), file);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
}

for (const root of ['src', 'app']) {
  for (const name of readdirSync(root, { recursive: true })) {
    const file = join(root, name);
    if (/\.tsx?$/.test(file) && !SKIP.test(file)) scan(file);
  }
}
for (const [text, file] of missing) console.log(`${file}: ${text}`);
console.log(`${missing.size} without English`);
