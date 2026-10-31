import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const targetFile = path.resolve(__dirname, '../src/buildInfo.ts');

const now = Date.now();
const content = `// Auto-generated build timestamp during build/deploy. Do not edit manually.
export const BUILD_TIMESTAMP = ${now};
`;

fs.writeFileSync(targetFile, content, 'utf-8');
console.log(`[buildInfo] Generated BUILD_TIMESTAMP = ${now} (${new Date(now).toISOString()})`);
