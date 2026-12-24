// matchUI.js — интерфейс матча (TASK 01: каркас HUD).
//
// MatchUI не знает ничего про физику и 3D — только DOM.
// Сейчас: экран загрузки, статистика цикла (FPS/Δt/время), статус движка,
// индикаторы клавиш WASD/Shift и баннер ошибок.
// Таймер, счёт и пауза появятся в TASK 17–18, стили для них — в match.css.

export class MatchUI {
  constructor(root = document) {
    this._root = root;
    this._els = {
      loader: root.getElementById('loader'),
      loaderText: root.getElementById('loader-text'),
      errorBanner: root.getElementById('error-banner'),
      errorText: root.getElementById('error-text'),
      status: root.getElementById('engine-status'),
      fps: root.getElementById('stat-fps'),
      delta: root.getElementById('stat-delta'),
      elapsed: root.getElementById('stat-elapsed'),
      frames: root.getElementById('stat-frames'),
      resetCameraButton: root.getElementById('btn-reset-camera'),
      gltfDot: root.getElementById('gltf-status-dot'),
      gltfText: root.getElementById('gltf-status-text'),
      animLabel: root.getElementById('anim-state-label'),
      demoToggleBtn: root.getElementById('btn-demo-toggle'),
      ballKickBtn: root.getElementById('btn-ball-kick'),
      ballResetBtn: root.getElementById('btn-ball-reset'),
      possessionDot: root.getElementById('possession-dot'),
      possessionText: root.getElementById('possession-text'),
      matchPhase: root.getElementById('match-phase'),
    };

    this._keyChips = new Map();
    root.querySelectorAll?.('[data-key]').forEach((chip) => {
      this._keyChips.set(chip.dataset.key, chip);
    });

    this._lastStatsText = { fps: '', delta: '', elapsed: '', frames: '' };
  }

  setLoading(text) {
    if (this._els.loaderText) this._els.loaderText.textContent = text;
  }

  hideLoader() {
    if (this._els.loader) {
      this._els.loader.classList.add('is-hidden');
      window.__footballBooted = true;
      if (window.__footballBootTimer) {
        clearTimeout(window.__footballBootTimer);
        window.__footballBootTimer = null;
      }
    }
  }

  setStatus(text) {
    if (this._els.status) this._els.status.textContent = text;
  }

  showError(message) {
    console.error('[FOOTBALL SZN]', message);
    if (this._els.errorText) this._els.errorText.textContent = message;
    this._els.errorBanner?.classList.remove('is-hidden');
    this.setLoading('Не удалось запустить игру');
  }

  /** Статистика цикла. Текст переписываем только при изменении значения. */
  updateStats(stats) {
    const next = {
      fps: String(stats.fps),
      delta: `${stats.deltaMs} мс`,
      elapsed: `${stats.elapsed.toFixed(1)} с`,
      frames: String(stats.frames),
    };

    if (next.fps !== this._lastStatsText.fps && this._els.fps) {
      this._els.fps.textContent = next.fps;
    }
    if (next.delta !== this._lastStatsText.delta && this._els.delta) {
      this._els.delta.textContent = next.delta;
    }
    if (next.elapsed !== this._lastStatsText.elapsed && this._els.elapsed) {
      this._els.elapsed.textContent = next.elapsed;
    }
    if (next.frames !== this._lastStatsText.frames && this._els.frames) {
      this._els.frames.textContent = next.frames;
    }
    this._lastStatsText = next;
  }

  /** Подключить контроллер ввода: подсветка чипов WASD/Shift в HUD. */
  bindPlayerController(playerController) {
    const render = (snapshot) => {
      this._setChip('KeyW', snapshot.forward);
      this._setChip('KeyA', snapshot.left);
      this._setChip('KeyS', snapshot.back);
      this._setChip('KeyD', snapshot.right);
      this._setChip('ShiftLeft', snapshot.sprint);
      this._setChip('ShiftRight', snapshot.sprint);
      this._setChip('KeyE', snapshot.pass);
      this._setChip('Space', snapshot.shoot);
      this._setChip('KeyQ', snapshot.switchPlayer);
    };
    playerController.onStateChange = render;
    render(playerController.getStateSnapshot());
  }

  /** Статус проверки GLTFLoader (TASK 03): точка-индикатор и текст в панели модулей. */
  setGLTFStatus(text, ok = true) {
    if (this._els.gltfText) this._els.gltfText.textContent = text;
    this._els.gltfDot?.classList.toggle('dot--off', !ok);
  }

  /** Кнопки анимаций TASK 04: клик -> onSelect(state), кнопка демо -> onToggleDemo(). */
  bindAnimationControls({ onSelect, onToggleDemo } = {}) {
    this._animButtons = new Map();
    this._root.querySelectorAll?.('[data-anim]').forEach((button) => {
      this._animButtons.set(button.dataset.anim, button);
      button.addEventListener('click', () => {
        this.setAnimationState(button.dataset.anim);
        onSelect?.(button.dataset.anim);
      });
    });
    this._els.demoToggleBtn?.addEventListener('click', () => onToggleDemo?.());
  }

  /** Подсветить активную анимацию и обновить подпись текущего состояния. */
  setAnimationState(state) {
    const labels = {
      idle: 'Покой', run: 'Бег', sprint: 'Спринт', stop: 'Стоп', turn: 'Поворот 180°', shoot: 'Удар', dive: 'Бросок вратаря',
    };
    if (this._els.animLabel && labels[state]) {
      this._els.animLabel.textContent = labels[state];
    }
    this._animButtons?.forEach((button, name) => {
      button.classList.toggle('is-active', name === state);
    });
  }

  setDemoEnabled(enabled) {
    if (!this._els.demoToggleBtn) return;
    this._els.demoToggleBtn.textContent = enabled ? 'Демо: вкл' : 'Демо: выкл';
    this._els.demoToggleBtn.classList.toggle('is-active', Boolean(enabled));
  }

  /** Тестовые кнопки мяча TASK 06 (удар к воротам / мяч перед игроком). */
  bindBallControls({ onKick, onReset } = {}) {
    this._els.ballKickBtn?.addEventListener('click', () => onKick?.());
    this._els.ballResetBtn?.addEventListener('click', () => onReset?.());
  }

  /** Фаза матча в центральной плашке (TASK 16): РАЗВОДКА / ИГРА ИДЁТ / ГОЛ! … */
  setMatchPhase(text) {
    if (this._els.matchPhase) this._els.matchPhase.textContent = text;
  }

  /** Индикатор владения мячом активным игроком (TASK 07, TASK 10) в подсказках управления. */
  setPossession(owned) {
    if (this._els.possessionText) {
      this._els.possessionText.textContent = owned ? 'Мяч у тебя' : 'Мяч не у тебя';
    }
    this._els.possessionDot?.classList.toggle('dot--off', !owned);
  }

  bindResetCamera(handler) {
    this._els.resetCameraButton?.addEventListener('click', handler);
  }

  _setChip(code, active) {
    const chip = this._keyChips.get(code);
    if (chip) chip.classList.toggle('is-active', Boolean(active));
  }
}
