import assert from 'node:assert/strict';

// Sample text on the dialogs' opaque, solid surfaces. Do not infer contrast
// from a screenshot of wallpaper, translucent controls or disabled elements.
export async function checkDialogContrast(dialog, selector) {
  const samples = await dialog.locator(selector).evaluateAll((nodes) => {
    const luminance = (css) => {
      if (!css?.startsWith('rgb(')) throw Error('Missing opaque dialog color');
      const [r, g, b] = css
        .match(/[\d.]+/g)
        .map((x) => Number(x) / 255)
        .map((v) =>
          v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4),
        );
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return nodes
      .filter((node) => node.getClientRects().length && node.textContent.trim())
      .map((node) => {
        let surface = node;
        while (
          surface &&
          !getComputedStyle(surface).backgroundColor.startsWith('rgb(')
        )
          surface = surface.parentElement;
        const a = luminance(getComputedStyle(node).color);
        const b = luminance(getComputedStyle(surface).backgroundColor);
        return {
          element: node.className || node.tagName,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      });
  });
  assert.ok(samples.length > 0, 'No visible dialog text to check');
  for (const row of samples)
    assert.ok(
      row.ratio >= 4.5,
      'Low contrast in ' + row.element + ': ' + row.ratio,
    );
  console.log(
    'DIALOG_CONTRAST',
    samples.length,
    Math.min(...samples.map((v) => v.ratio)).toFixed(2),
  );
}
