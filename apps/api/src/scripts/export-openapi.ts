import fs from 'fs';
import path from 'path';
import { openApiSpec } from '../openapi/spec';

const outPath = path.resolve(process.cwd(), '../../docs/openapi/node-api.openapi.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(openApiSpec, null, 2));
console.log(`Exported OpenAPI spec to ${outPath}`);
