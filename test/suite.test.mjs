import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LAB_SUITE,
  buildLabUrl,
  mapFcToSampleRate,
  parseDspHandoff,
  parseSearch,
} from '../src/suite.js';

test('LAB_SUITE 顺序、端口与线上地址与套件约定一致', () => {
  assert.deepEqual(
    LAB_SUITE.map((item) => [item.id, item.port]),
    [
      ['ruochu-lab', 4185],
      ['ruochu-rf', 4186],
      ['ruochu-logic', 4187],
      ['ruochu-em', 4188],
      ['ruochu-ctrl', 4189],
      ['ruochu-dsp', 4190],
      ['ruochu-spice', 4191],
      ['ruochu-cpu', 4192],
      ['ruochu-power', 4193],
    ],
  );
  assert.equal(LAB_SUITE[5].url, 'https://ruochuawa.github.io/ruochu-dsp/');
});

test('buildLabUrl 在本地与 GitHub Pages 间切换，并过滤空参数', () => {
  const local = buildLabUrl('ruochu-ctrl', { from: 'dsp', filterFc: 80, label: '' }, { hostname: '127.0.0.1' });
  assert.equal(local, 'http://127.0.0.1:4189/?from=dsp&filterFc=80');
  const pages = buildLabUrl('ruochu-lab', { from: 'dsp', tab: 'filter', fc: 80 }, { hostname: 'ruochuawa.github.io' });
  assert.equal(pages, 'https://ruochuawa.github.io/ruochu-lab/?from=dsp&tab=filter&fc=80');
  const bare = buildLabUrl('ruochu-dsp', {}, { hostname: 'localhost' });
  assert.equal(bare, 'http://localhost:4190/');
});

test('DSP 能解析 spice/lab/ctrl 联动参数，并把超奈奎斯特 fc 映射下来', () => {
  const q = parseSearch('?from=spice&fc=159&type=lowpass&q=0.707&label=Sallen-Key');
  assert.equal(q.from, 'spice');
  const handoff = parseDspHandoff('?from=spice&fc=159&type=lowpass&q=0.707&label=Sallen-Key%20低通', 1000);
  assert.equal(handoff.type, 'lowpass');
  assert.equal(handoff.fc, 159);
  assert.equal(handoff.mapped, false);
  assert.ok(Math.abs(handoff.Q - 0.707) < 1e-9);

  const high = parseDspHandoff('?from=lab&fc=2000&type=highpass', 1000);
  assert.equal(high.mapped, true);
  assert.ok(high.fc < 450);
  const mapped = mapFcToSampleRate(2000, 1000);
  assert.equal(mapped.mapped, true);
  assert.equal(parseDspHandoff('?from=dsp&fc=80', 1000), null);
});
