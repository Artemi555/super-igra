// tests/boot.test.mjs — статический контроль запуска в браузере.
// Регрессия 2026-12: importmap в index.html не содержал "three/addons/",
// поэтому браузер падал на импорте GLTFLoader в modelLoader.js, а Node-тесты
// этого не видели (там свой загрузчик three-loader.mjs).
// Тест: каждый bare-specifier из js/*.js обязан разрешаться importmap
// в существующий файл.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function readImportmap() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const match = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  assert.ok(match, 'в index.html нет importmap');
  return JSON.parse(match[1]).imports;
}

function resolveSpecifier(spec, map) {
  if (map[spec]) return map[spec];
  const prefix = Object.keys(map).find((k) => k.endsWith('/') && spec.startsWith(k));
  if (prefix) return map[prefix] + spec.slice(prefix.length);
  return null;
}

describe('Boot — importmap покрывает все bare-specifiers', () => {
  it('каждый импорт вида from \'...\' без точки резолвится в файл', () => {
    const map = readImportmap();
    const jsDir = path.join(root, 'js');
    const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
    assert.ok(files.length > 10, 'мало файлов для проверки');

    const resolved = new Map();
    for (const file of files) {
      const src = fs.readFileSync(path.join(jsDir, file), 'utf8');
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1];
        if (spec.startsWith('.') || spec.startsWith('/')) continue;
        if (!resolved.has(spec)) resolved.set(spec, resolveSpecifier(spec, map));
      }
    }

    assert.ok(resolved.size >= 2, `ожидались хотя бы three и three/addons/*, найдено: ${[...resolved.keys()]}`);
    for (const [spec, target] of resolved) {
      assert.ok(target, `specifier "${spec}" не покрыт importmap`);
      const filePath = path.join(root, target.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(filePath), `"${spec}" -> "${target}" не существует`);
    }
  });
});
