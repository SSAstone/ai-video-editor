import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextConfig } from '../../packages/eslint-config/next.mjs';

export default nextConfig(path.dirname(fileURLToPath(import.meta.url)));
