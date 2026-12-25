import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_DOC_PATH = path.resolve(__dirname, '../docs/architecture-diagrams.md');

export const REQUIRED_SERVICES = [
  'Frontend',
  'Freighter Wallet',
  'Soroban RPC',
  'Soroban Contract',
  'Backend / Indexer',
  'PostgreSQL',
  'Redis',
];

export function validateArchitectureDiagrams(markdown) {
  const errors = [];

  if (!markdown.includes('## Authoritative Source & Review Steps')) {
    errors.push('Missing "## Authoritative Source & Review Steps" section.');
  }

  const mermaidFences = markdown.match(/```mermaid/g) || [];
  const closingFences = markdown.match(/```\s*$/gm) || [];
  if (mermaidFences.length === 0) {
    errors.push('No Mermaid diagrams found.');
  } else if (closingFences.length < mermaidFences.length) {
    errors.push('Unclosed Mermaid code block detected.');
  }

  if (!markdown.includes('read:') || !markdown.includes('write:')) {
    errors.push('Diagrams must explicitly distinguish read: and write: paths.');
  }

  for (const service of REQUIRED_SERVICES) {
    if (!markdown.includes(service)) {
      errors.push(`Missing service in diagram inventory: ${service}`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

if (process.argv[1] === __filename) {
  const docPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_DOC_PATH;
  const content = fs.readFileSync(docPath, 'utf8');
  const result = validateArchitectureDiagrams(content);

  if (!result.ok) {
    console.error('Architecture diagram validation failed:');
    for (const err of result.errors) {
      console.error(`- ${err}`);
    }
    process.exit(1);
  }

  console.log(`Architecture diagrams validated successfully: ${docPath}`);
}
