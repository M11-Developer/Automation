const path = require('node:path');
const { access, readFile } = require('node:fs/promises');

async function main() {
  const distDir = path.resolve('dist');
  const htmlPath = path.join(distDir, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const references = [...html.matchAll(/\b(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((reference) => !/^(?:[a-z][a-z\d+.-]*:|#)/i.test(reference));

  if (references.length === 0) {
    throw new Error('No local renderer assets were found in dist/index.html.');
  }

  for (const reference of references) {
    if (!reference.startsWith('./')) {
      throw new Error(`Renderer asset must be relative for Electron file:// loading: ${reference}`);
    }
    const assetPath = path.resolve(distDir, reference);
    const relativePath = path.relative(distDir, assetPath);
    if (relativePath === '..' || relativePath.startsWith(`..${path.sep}`) || path.isAbsolute(relativePath)) {
      throw new Error(`Renderer asset escapes the dist directory: ${reference}`);
    }
    await access(assetPath);
  }

  console.log(`Verified ${references.length} relative renderer assets for Electron file:// loading.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
