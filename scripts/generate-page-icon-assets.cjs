// Generate transparent filled artwork from the same IconPark components as the outline picker.
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { writeFileSync, mkdirSync, readFileSync } = require('node:fs');
const ts = require('typescript');

const icons = new Map();
const root = 'public/images/iconpark-filled';
const check = process.argv.includes('--check');
for (const file of [
  'src/shared/page-icons.ts',
  'src/shared/additional-page-icons.ts',
]) {
  const moduleFile = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
  );
  for (const item of moduleFile.statements) {
    const source = item.moduleSpecifier?.text;
    if (!source?.startsWith('@icon-park/react/es/icons/')) continue;
    const id =
      item.importClause?.name?.text ??
      item.exportClause?.elements[0]?.name?.text;
    if (!id || icons.has(id))
      throw new Error(
        'Missing or duplicated icon alias in ' + file + ': ' + source,
      );
    icons.set(id, source.split('/').at(-1));
  }
}
if (!icons.size) throw new Error('No IconPark components found');
if (!check) mkdirSync(root, { recursive: true });
for (const [id, name] of icons) {
  const Icon = require('@icon-park/react/lib/icons/' + name).default;
  const html = renderToStaticMarkup(
    createElement(Icon, {
      theme: 'filled',
      fill: '#000',
      size: 48,
      strokeWidth: 3,
    }),
  );
  const svg = html.match(/<svg[\s\S]*?<\/svg>/)[0];
  // IconPark creates random clipPath IDs. Keep each ID/reference pair stable
  // so two generations in separate processes produce identical artwork.
  const ids = new Map();
  const shapes = svg
    .slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'))
    .replace(/icon-[0-9a-f]+/g, (key) => {
      if (!ids.has(key)) ids.set(key, 'icon-' + id + '-' + ids.size);
      return ids.get(key);
    })
    .replaceAll('#000', '#MASKWHITE')
    .replaceAll('#FFF', '#000')
    .replaceAll('#MASKWHITE', '#fff');

  const target = root + '/' + id + '.svg';
  const content = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><mask id="shape" maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48" style="mask-type:luminance">${shapes}</mask><path fill="white" mask="url(#shape)" d="M0 0h48v48H0z"/></svg>`;
  if (check) {
    if (readFileSync(target, 'utf8') !== content)
      throw new Error('Artwork out of date: ' + target);
  } else writeFileSync(target, content);
}
console.log(
  check ? 'PASS' : 'Generated',
  icons.size,
  'IconPark SVG masks from React',
);
