import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const sourceDirectory = dirname(fileURLToPath(import.meta.url));
const scriptsDirectory = join(sourceDirectory, '..', 'scripts');
const outputPath = join(scriptsDirectory, 'platypus.js');
const licenses = await Promise.all(
  ['acorn', 'entities', 'marked', 'parse5'].map(async (pkg) => {
    const license = await readFile(join(sourceDirectory, 'node_modules', pkg, 'LICENSE'), 'utf8');
    return `/* ${pkg}\n${license} */`;
  }),
);
const result = await build({
  entryPoints: [join(sourceDirectory, 'src', 'index.ts')],
  outfile: outputPath,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  banner: { js: '#!/usr/bin/env node' },
  footer: { js: licenses.join('\n') },
  metafile: true,
  write: false,
});

// 构建阶段拦住外部包导入, 确保闭源发布的单文件脱离源码和 node_modules 仍能执行。
for (const output of Object.values(result.metafile.outputs)) {
  for (const dependency of output.imports) {
    if (!dependency.external || !dependency.path.startsWith('node:')) {
      throw new Error(`产物包含非 Node 内置依赖: ${dependency.path}`);
    }
  }
}
if (result.outputFiles.length !== 1) throw new Error('构建必须只生成一个 JS 文件');
await mkdir(scriptsDirectory, { recursive: true });
await writeFile(outputPath, result.outputFiles[0].contents);
await chmod(outputPath, 0o755);
console.log(`已生成 ${outputPath}`);
