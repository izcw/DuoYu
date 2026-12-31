import { JSDOM } from 'jsdom';
import * as React from 'react';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const dom = new JSDOM('<!doctype html><body></body>', {
  url: 'https://fixtures.invalid/',
  pretendToBeVisual: true,
});
Object.assign(globalThis, {
  document: dom.window.document,
  window: dom.window,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
});
const { createRoot } = await import('react-dom/client');
const { flushSync } = await import('react-dom');
const signals = await import('@preact/signals-react');
const runtime = await import('@preact/signals-react/runtime');

function compile(source) {
  return ts
    .transpileModule(source, {
      fileName: 'fixture.tsx',
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.React,
      },
      transformers: {
        before: [
          () => (root) =>
            ts.factory.updateSourceFile(
              root,
              root.statements.filter((node) => !ts.isImportDeclaration(node)),
            ),
        ],
      },
    })
    .outputText.replace(/^export (default )?/gm, '')
    .replace(/^\{\};?$/gm, '');
}
function execute(source, bindings, expression) {
  return new Function(
    ...Object.keys(bindings),
    compile(source) + '\nreturn ' + expression,
  )(...Object.values(bindings));
}
const hooks = {
  React,
  useRef: React.useRef,
  useState: React.useState,
  useEffect: React.useEffect,
  useLayoutEffect: React.useLayoutEffect,
  useMemo: React.useMemo,
  useCallback: React.useCallback,
  useSignal: signals.useSignal,
  useComputed: signals.useComputed,
  useSignals: runtime.useSignals,
};
const shared = execute(
  readFileSync('src/shared/react.ts', 'utf8'),
  hooks,
  '{useChange,useInput,useElement,afterLayout}',
);

export function mountHook(hook, initialProps = {}) {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const root = createRoot(element);
  let result;
  function Probe(props) {
    result = hook(props);
    return null;
  }
  function render(props) {
    flushSync(() => root.render(React.createElement(Probe, props)));
  }
  render(initialProps);
  return {
    get current() {
      return result;
    },
    render,
    unmount() {
      root.unmount();
      element.remove();
    },
  };
}

// Mount production hooks and handlers. Only the final JSX is replaced by a
// view of their state, so tests can finish network calls in a chosen order.
export function mountController(file, fields, props, services) {
  const source = readFileSync(file, 'utf8').replaceAll(
    'import.meta.env.VITE_SYNC_URL',
    JSON.stringify('https://sync.duoyu.link'),
  );
  const tree = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TSX,
  );
  const component = tree.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) &&
      node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
  );
  const view = component?.body?.statements.at(-1);
  if (!view || !ts.isReturnStatement(view) || !component.name)
    throw Error('Missing view for ' + file);
  const instrumented =
    source.slice(0, view.getStart()) +
    'return {' +
    fields +
    '};' +
    source.slice(view.end);
  const controller = execute(
    instrumented,
    { ...hooks, ...shared, ...services },
    component.name.text,
  );
  return mountHook(controller, props);
}
