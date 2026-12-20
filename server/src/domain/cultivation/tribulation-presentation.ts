import { TRIBULATION, type TribulationResult } from '../ch3-golden-tribulation.ts';
/** Group the existing single settlement. No extra RNG, damage calculation or submission. */
export function tribulationWaveText(result: Pick<TribulationResult, 'success' | 'boltsSurvived'>): string {
  let start = 0;
  return TRIBULATION.waves.map((wave, index) => {
    const end = start + wave.count;
    const survived = Math.max(0, Math.min(wave.count, result.boltsSurvived - start));
    const status = survived === wave.count ? '已渡过' : result.boltsSurvived >= start ? '止步于第' + (result.boltsSurvived + 1) + '道' : '未开始';
    const text = '第' + (index + 1) + '波（第' + (start + 1) + '—' + end + '道）：' + status + ' · 扛过 ' + survived + '/' + wave.count + ' 道';
    start = end;
    return text;
  }).join('\n');
}
