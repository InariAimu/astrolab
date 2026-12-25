import { tr, subscribe } from '../i18n.ts';
import { coordinate, pastedPair, preview } from './coordinates.js';

const axes = ['lat', 'lon'];
const hint = '支持十进制度、度分和度分秒，可在任一栏粘贴整组坐标';

// The React editor and the atlas share the same native form controls.
class SiteCoordinates extends HTMLElement {
  connectedCallback() {
    this.stop = subscribe(() => this.translate());
    if (this.inputs) return this.translate();
    this.innerHTML = `
      <label><span></span>
        <input id="lat" name="lat" type="text" required autocomplete="off" spellcheck="false"
          aria-describedby="lat-preview">
        <small id="lat-preview"></small>
      </label>
      <label><span></span>
        <input id="lon" name="lon" type="text" required autocomplete="off" spellcheck="false"
          aria-describedby="lon-preview">
        <small id="lon-preview"></small>
      </label>
      <small class="coordinate-note" role="status"></small>`;
    this.note = this.querySelector('.coordinate-note');
    this.note.textContent = tr(hint);
    this.inputs = {};
    for (const axis of axes) {
      const input = this.inputs[axis] = this.querySelector('#' + axis);
      const initial = this.getAttribute(axis) ?? '';
      input.value = /e/i.test(initial)
        ? Number(initial).toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 17 })
        : initial;
      input.addEventListener('input', () => {
        this.note.textContent = tr(hint);
        this.note.removeAttribute('data-error');
        this.update(axis);
      });
      input.addEventListener('paste', event => this.paste(event));
    }
    this.translate();
  }

  disconnectedCallback() { this.stop(); }

  translate() {
    this.note.textContent = tr(hint);
    this.note.removeAttribute('data-error');
    for (const axis of axes) {
      const input = this.inputs[axis];
      input.parentElement.querySelector('span').textContent = axis === 'lat' ? tr('纬度（北纬为正）') : tr('经度（东经为正）');
      input.placeholder = axis === 'lat' ? tr('北纬 N / 南纬 S') : tr('东经 E / 西经 W');
      if (input.value || input.hasAttribute('aria-invalid')) this.update(axis);
    }
  }

  update(axis) {
    const input = this.inputs[axis];
    const output = this.querySelector('#' + axis + '-preview');
    try {
      output.textContent = preview(coordinate(input.value, axis), axis);
      input.setCustomValidity('');
      input.removeAttribute('aria-invalid');
    } catch (error) {
      output.textContent = error.message;
      input.setCustomValidity(error.message);
      input.setAttribute('aria-invalid', 'true');
    }
  }

  paste(event) {
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    try {
      const pair = pastedPair(text);
      if (!pair) return;
      event.preventDefault();
      for (const axis of axes) {
        this.inputs[axis].value = pair[axis];
        this.update(axis);
      }
      this.note.removeAttribute('data-error');
      this.note.textContent = /WGS[\s-]*84/i.test(text.normalize('NFKC'))
        ? tr('已识别 WGS84，已填入纬度和经度') : tr('已填入纬度和经度');
    } catch (error) {
      event.preventDefault();
      this.note.setAttribute('data-error', '');
      this.note.textContent = error.message + tr('，原值已保留');
    }
  }

  get value() {
    return {
      lat: coordinate(this.inputs.lat.value, 'lat').value,
      lon: coordinate(this.inputs.lon.value, 'lon').value,
    };
  }
}

customElements.define('site-coordinates', SiteCoordinates);
