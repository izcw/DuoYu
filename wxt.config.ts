import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPublicKey } from 'node:crypto';
import distributionIdentity from './extension-identity.json';

// Keep upstream files byte-identical. The worker links the exact same
// program so the GPU driver can reuse it when React enables the glass.
function glassProgram() {
  const source = readFileSync('src/components/liquid-glass/engine.ts', 'utf8');
  function shader(name: 'VERTEX' | 'FRAGMENT') {
    const marker = 'const ' + name + ' = `';
    const start = source.indexOf(marker);
    const end = source.indexOf('`', start + marker.length);
    const code = source
      .slice(start + marker.length, end)
      .replaceAll('\r\n', '\n');
    if (
      start < 0 ||
      end < 0 ||
      !code.startsWith('#version 300 es') ||
      code.includes('${')
    )
      throw new Error(
        'Check Liquid Glass program after upstream update: ' + name,
      );
    return code;
  }
  return { vertex: shader('VERTEX'), fragment: shader('FRAGMENT') };
}

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    define: { __DUOYU_GLASS_PROGRAM__: JSON.stringify(glassProgram()) },
    plugins: [
      tailwindcss(),
      {
        name: 'duoyu-bundled-licenses',
        config(config) {
          // WXT builds the worker and UI independently into one directory.
          const entry = config.build?.lib ? 'background' : 'pages';
          return {
            build: { license: { fileName: 'licenses/' + entry + '.md' } },
          };
        },
      },
      {
        name: 'duoyu-glass-first-paint',
        enforce: 'pre',
        resolveId(id, importer) {
          // These two React wrappers pass only the kit's disabled prop.
          // Avoid changing other imports or resolving the wrappers recursively.
          if (
            !importer
              ?.replaceAll('\\', '/')
              .includes('/src/components/liquid-glass/')
          )
            return;
          if (id === './glass-layer')
            return resolve('src/shared/glass/GlassLayer.tsx');
          if (id === './glass-lens')
            return resolve('src/shared/glass/GlassLens.tsx');
        },
      },
    ],
  }),
  manifest: () => {
    const issuerValue = process.env.VITE_AUTH_ISSUER?.trim();
    if (!issuerValue) {
      throw new Error(
        '缺少认证环境配置：请先将 .env.example 复制为 .env，并配置 VITE_AUTH_ISSUER、VITE_AUTH_CLIENT_ID 和 VITE_AUTH_SCOPE',
      );
    }
    let issuer: URL;
    try {
      issuer = new URL(issuerValue);
    } catch {
      throw new Error('VITE_AUTH_ISSUER 必须是有效的 http 或 https URL');
    }
    if (
      !['http:', 'https:'].includes(issuer.protocol) ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash
    ) {
      throw new Error('请在 .env 中配置有效的 VITE_AUTH_ISSUER');
    }
    if (!process.env.VITE_AUTH_CLIENT_ID || !process.env.VITE_AUTH_SCOPE) {
      throw new Error(
        '请在 .env 中配置 VITE_AUTH_CLIENT_ID 和 VITE_AUTH_SCOPE',
      );
    }
    // Unpacked releases have a persistent identity. Store builds can supply
    // their own public manifest key when the store assigns one.
    const extensionKey = (
      process.env.VITE_EXTENSION_PUBLIC_KEY?.trim() || distributionIdentity.key
    ).replace(/\s/g, '');
    try {
      const bytes = Buffer.from(extensionKey, 'base64');
      const key = createPublicKey({
        key: bytes,
        format: 'der',
        type: 'spki',
      });
      if (
        key.asymmetricKeyType !== 'rsa' ||
        bytes.toString('base64') !== extensionKey ||
        !key.export({ format: 'der', type: 'spki' }).equals(bytes)
      )
        throw new Error('Invalid public key');
    } catch {
      throw new Error(
        '扩展身份必须为 Base64 RSA 公钥，请检查 extension-identity.json 或 VITE_EXTENSION_PUBLIC_KEY',
      );
    }
    return {
      key: extensionKey,
      name: '多鱼 · 新标签页',
      description: '让搜索更便捷，让收藏更有序。',
      host_permissions: ['http://*/*', 'https://*/*'],
      permissions: ['storage', 'tabs', 'tabGroups', 'favicon', 'identity'],
      action: {
        default_title: '多鱼',
        default_state: 'enabled',
        default_icon: {
          16: '/icons/16.png',
          32: '/icons/32.png',
          48: '/icons/48.png',
        },
      },
      icons: {
        16: '/icons/16.png',
        32: '/icons/32.png',
        48: '/icons/48.png',
        128: '/icons/128.png',
      },
    };
  },
});
