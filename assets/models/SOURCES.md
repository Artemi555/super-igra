# Источники моделей (assets/models)

## BaseCharacter.glb — проверочный CC0-ассет для GLTFLoader

- **Файл:** `BaseCharacter.glb` (927 680 байт): 1 меш, 2 материала, 1 скин,
  16 анимационных клипов: Death, Defeat, Idle, Jump, PickUp, Punch, RecieveHit,
  Roll, Run, Run_Carry, Shoot_OneHanded, SitDown, StandUp, SwordSlash, Walk, Walk_Carry.
- **Источник:** Quaternius Ultimate Animated Character Pack (2019),
  зеркало `wellmota/tutory-personagens` (папка `quaternius-uac`) на GitHub.
- **Лицензия:** CC0 1.0 Universal (Public Domain Dedication) — см. `QUATERNIUS_CC0_LICENSE.txt`.
  Коммерческое использование и распространение разрешены, атрибуция не требуется.
- **Назначение в проекте:** проверка системы загрузки GLB/GLTF (`js/modelLoader.js`)
  на настоящем анимированном ассете. В игровой сцене НЕ используется:
  главный герой — собственная low-poly модель из `js/playerModel.js`
  (футбольная форма, пропорции и стиль под ТЗ).

## Почему футболист не взят готовой моделью

Рассматривались варианты: статические CC0-модели футболистов (без рига и анимаций
для TASK 04) и Mixamo-персонажи (ограничения на редистрибуцию ассетов).
Собственная процедурная модель закрывает TASK 03 («Создать или подключить»),
даёт пивоты суставов для TASK 04 и легко перекрашивается под две команды в TASK 11.
Если позже появится лицензированный анимированный GLB-футболист,
подключение — через тот же `modelLoader.js` заменой билдера в `main.js`.
