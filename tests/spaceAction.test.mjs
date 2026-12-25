// tests/spaceAction.test.mjs — Space по владению мячом.
// Проверяем чистую функцию resolveSpaceAction из main.js (импорт с заглушками
// rAF/DOM, boot не запускаем): с мячом — удар, без мяча — подкат.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./three-loader.mjs', import.meta.url);

// Заглушки окружения ДО импорта main.js: на верхнем уровне он только ставит
// requestAnimationFrame(boot...) — boot мы не запускаем.
globalThis.requestAnimationFrame = () => {};
globalThis.window = globalThis;
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { resolveSpaceAction } = await import('../js/main.js');

describe('Space: удар с мячом / подкат без мяча', () => {
  it('при ведении мяча (владение есть) Space — удар', () => {
    assert.equal(resolveSpaceAction(true), 'shoot');
  });

  it('без мяча (владения нет) Space — подкат', () => {
    assert.equal(resolveSpaceAction(false), 'slide');
  });
});
