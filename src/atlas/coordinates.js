import { tr } from '../i18n.ts';
const labels = { lat: '纬度', lon: '经度' };
const directions = { N: 'lat', S: 'lat', E: 'lon', W: 'lon' };
const datum = /^WGS[\s-]*84\s*[:，,]?\s*|(?:\(\s*WGS[\s-]*84\s*\)|WGS[\s-]*84)$/;

function normalize(raw) {
  const text = raw.toUpperCase().replace(/[º˚]/g, '°').normalize('NFKC').trim();
  if (text.length > 200) throw Error(tr('坐标过长'));
  const other = text.match(/GCJ[\s-]*0?2|BD[\s-]*0?9|火星坐标|百度坐标/);
  if (other) throw Error(tr('请先将 {0} 坐标转换为 WGS84', other[0]));
  return text.replace(datum, '').trim()
    .replace(/北[纬緯]/g, 'N').replace(/南[纬緯]/g, 'S')
    .replace(/[东東][经經]/g, 'E').replace(/西[经經]/g, 'W')
    .replace(/[−–]/g, '-').replace(/度/g, '°')
    .replace(/[分′’‘]/g, "'").replace(/''|[秒″“”]/g, '"');
}

// The smallest component alone may be fractional. The last unit is optional.
const decimal = /^(\d+(?:\.\d+)?|\.\d+)\s*°?$/;
const minutes = /^(\d+)(?:\s*°\s*|\s+)(\d+(?:\.\d+)?)\s*'?$/;
const seconds = /^(\d+)(?:\s*°\s*|\s+)(\d+)(?:\s*'\s*|\s+)(\d+(?:\.\d+)?)\s*"?$/;

function parts(text) {
  const direction = text.match(/^[NSEW]|[NSEW]$/)?.[0];
  const number = text.replace(/^[NSEW]|[NSEW]$/, '').trim();
  const sign = number.match(/^[+-]/)?.[0];
  const body = number.replace(/^[+-]/, '');
  const match = decimal.exec(body) || minutes.exec(body) || seconds.exec(body);
  if (!match) throw Error(tr('请检查度、分、秒格式'));
  const [, d, m = '0', s = '0'] = match;
  if (+m >= 60 || +s >= 60) throw Error(tr('分和秒须小于 60'));
  const negative = direction ? direction === 'S' || direction === 'W' : sign === '-';
  if (sign && (sign === '-') !== negative) throw Error(tr('正负号与方向冲突'));
  const magnitude = +d + (+m + +s / 60) / 60;
  return { axis: directions[direction], value: negative ? -magnitude : magnitude, decimal: match.length === 2 };
}

function checked(result, axis) {
  const limit = axis === 'lat' ? 90 : 180;
  if (result.axis && result.axis !== axis) throw Error(axis === 'lat' ? tr('纬度方向应为 N 或 S') : tr('经度方向应为 E 或 W'));
  if (Math.abs(result.value) > limit) throw Error(tr('{0}须在 ±{1}° 内', tr(labels[axis]), limit));
  return result;
}

export function coordinate(raw, axis) {
  const text = normalize(raw);
  if (!text) throw Error(tr('请输入{0}', tr(labels[axis])));
  return checked(parts(text), axis);
}

export function preview({ value, decimal }, axis) {
  if (!decimal) return value.toFixed(8) + '°';
  const dir = (axis === 'lat' ? 'NS' : 'EW')[value < 0 ? 1 : 0];
  // Round before splitting to carry 59.995 seconds into the next minute.
  const ticks = Math.round(Math.abs(value) * 360000);
  const d = Math.floor(ticks / 360000);
  const m = Math.floor(ticks / 6000) % 60;
  const s = ((ticks % 6000) / 100).toFixed(2);
  return dir + d + '°' + String(m).padStart(2, '0') + '′' + s.padStart(5, '0') + '″';
}

function pair(first, second) {
  const a = parts(first), b = parts(second);
  const reversed = a.axis === 'lon' || b.axis === 'lat';
  checked(a, reversed ? 'lon' : 'lat');
  checked(b, reversed ? 'lat' : 'lon');
  // Keep the pasted digits, including fractional seconds, until save.
  const pretty = text => text.replace(/'/g, '′').replace(/"/g, '″');
  return { lat: pretty(reversed ? second : first), lon: pretty(reversed ? first : second) };
}

// Return null for a single value, leaving regular paste and selection edits native.
export function pastedPair(raw) {
  const text = normalize(raw);
  const separated = text.split(/\s*(?:[,;、]|\r?\n|\t)\s*/);
  if (separated.length > 1) {
    if (separated.length !== 2 || !separated.every(Boolean)) throw Error(tr('请粘贴一组完整的经纬度'));
    return pair(...separated);
  }
  const markers = [...text.matchAll(/[NSEW]/g)];
  if (markers.length === 2) {
    const [a, b] = markers;
    // N12 E145, 12N 145E, and N12°03′45.67″E145°15′12.34″.
    const split = a.index === 0 ? b.index : a.index + 1;
    return pair(text.slice(0, split).trim(), text.slice(split).trim());
  }
  if (markers.length > 2) throw Error(tr('请检查经纬度方向'));
  if (markers.length) return null;
  const tokens = text.split(/\s+/);
  // Prefer a single valid space-separated DMS or DM over a guessed pair.
  if (tokens.length === 2 && (tokens[0].includes('.') || /^[+-]/.test(tokens[1]) ||
      tokens[1].endsWith('°') || +tokens[1] >= 90)) {
    return pair(...tokens);
  }
  if ([4, 6].includes(tokens.length) && tokens.every(t => /^[+-]?\d+(?:\.\d+)?$/.test(t))) {
    const half = tokens.length / 2;
    return pair(tokens.slice(0, half).join(' '), tokens.slice(half).join(' '));
  }
  const cut = text.search(/\s+(?=[+-]?\d+°)/);
  if (cut > 0) return pair(text.slice(0, cut), text.slice(cut).trim());
  return null;
}
