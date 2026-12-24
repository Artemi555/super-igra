// tests/three-loader.mjs — Node loader-хук для тестов:
// позволяет модулям игры импортировать 'three' и 'three/addons/*'
// из локального вендора, как это делает браузер по importmap в index.html.
import { pathToFileURL } from 'node:url';

export async function resolve(specifier, context, next) {
  if (specifier === 'three') {
    return {
      url: pathToFileURL(new URL('../js/vendor/three.module.min.js', import.meta.url).pathname).href,
      shortCircuit: true,
    };
  }
  if (specifier.startsWith('three/addons/')) {
    const rest = specifier.slice('three/addons/'.length);
    return {
      url: pathToFileURL(new URL(`../js/vendor/addons/${rest}`, import.meta.url).pathname).href,
      shortCircuit: true,
    };
  }
  return next(specifier, context);
}
