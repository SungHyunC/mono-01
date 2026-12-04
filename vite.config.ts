import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * three.js 번들 상단에 설치된 node_modules/three/LICENSE (MIT) 원문 전체를
 * `/*! ... *\/` 법적 고지 배너로 그대로 보존한다. 최소화(minify)가 끝난 뒤
 * generateBundle 단계에서 붙이므로 어떤 압축기도 지울 수 없다.
 */
function threeLicenseBanner(): Plugin {
  const licensePath = fileURLToPath(new URL('./node_modules/three/LICENSE', import.meta.url));
  const licenseText = readFileSync(licensePath, 'utf8').trim().replace(/\*\//g, '* /');
  const banner = `/*! three.js : node_modules/three/LICENSE (MIT)\n\n${licenseText}\n*/\n`;
  return {
    name: 'mono01-three-license-banner',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk' && output.name === 'three') {
          output.code = banner + output.code;
        }
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [threeLicenseBanner()],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('/node_modules/three/')) return 'three';
          return undefined;
        },
      },
    },
  },
});
