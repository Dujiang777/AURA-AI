import { memo, useId } from 'react';

// Fixed ridge profiles keep the sun and the slopes aligned as the pane changes size.
// Midpoint displacement adds smaller rock edges without a bitmap or runtime noise filter.
type Point = [number, number];
function ridge(points: Point[], seed: number) {
  let state = seed;
  const noise = () => {
    state = state * 16807 % 2147483647;
    return state / 2147483647 - 0.5;
  };
  const trace = ([x, y]: Point, [end, height]: Point): string => {
    if (end - x < 3) return 'L' + end.toFixed(1) + ' ' + height.toFixed(1);
    const mid: Point = [(x + end) / 2, (y + height) / 2 + noise() * Math.sqrt(end - x) * 1.35];
    return trace([x, y], mid) + trace(mid, [end, height]);
  };
  return points.reduce((d, p, i) => i ? d + trace(points[i-1], p) : 'M' + p.join(' '), '') + 'V350H0Z';
}

const far = ridge([[0,146],[92,120],[224,151],[336,136],[421,154],[517,104],[560,124],[598,105],
  [633,116],[696,83],[755,113],[814,102],[871,122],[967,66],[1013,87],[1083,67],[1200,135]], 3);
const east = ridge([[0,225],[438,178],[573,153],[628,145],[713,118],[776,139],[865,109],
  [922,85],[950,92],[992,61],[1012,66],[1050,34],[1081,61],[1100,54],[1152,88],[1200,74]], 31);
const west = ridge([[0,95],[120,153],[245,185],[332,154],[432,180],[518,142],[555,137],[624,117],
  [657,124],[692,108],[734,135],[804,161],[914,142],[1044,118],[1200,133]], 79);
const valley = ridge([[0,157],[230,198],[366,183],[446,170],[549,190],[674,162],[766,172],[864,142],
  [905,138],[963,114],[1029,110],[1078,79],[1110,91],[1200,59]], 23);
const forest = ridge([[0,189],[86,171],[205,175],[476,228],[627,205],[808,211],[960,184],
  [1027,159],[1097,153],[1172,113],[1200,98]], 12);

export const Horizon = memo(function Horizon() {
  const id = useId();
  return (
    <div className="horizon" aria-hidden="true">
      <div className="sun-disc" />
      <svg viewBox="0 0 1200 350" preserveAspectRatio="none">
        <defs>
          {['middle', 'slope', 'near'].map(tone => (
            <linearGradient key={tone} id={id + tone} x2="0" y2="1">
              <stop stopColor={`var(--${tone})`} />
              <stop offset=".44" stopColor="var(--haze)" stopOpacity=".48" />
            </linearGradient>
          ))}
          <linearGradient id={id + 'east'} x2=".16" y2=".65">
            <stop stopColor="var(--peak)" />
            <stop offset=".6" stopColor="var(--ridge)" />
            <stop offset="1" stopColor="var(--haze)" stopOpacity=".32" />
          </linearGradient>
          <linearGradient id={id + 'veil'} x2=".95" y2=".03">
            <stop stopColor="var(--sky)" />
            <stop offset=".29" stopColor="var(--sky)" stopOpacity=".9" />
            <stop offset=".69" stopColor="var(--sky)" stopOpacity="0" />
          </linearGradient>
          <clipPath id={id + 'snow'}><path d={east} /></clipPath>
        </defs>
        <path d={far} fill="var(--distant)" />
        <path d={east} fill={`url(#${id}east)`} />
        <g clipPath={`url(#${id}snow)`} fill="var(--snow)">
          <path d="M820 125L934 34L1058 24L1046 43L1034 47L1017 69L1022 57L996 74L1001 62L974 82L953 85L925 108L936 92L898 112Z" />
          <path opacity=".73" d="M1034 76L1052 26L1069 49L1052 39L1043 62Z M1051 87L1101 40L1152 76L1101 61L1074 78L1085 63Z" />
          <path opacity=".32" d="M865 121L914 92L880 122L945 96L911 117L962 101L914 142Z M990 99L1046 48L1029 73L1018 77Z" />
        </g>
        <path d={west} fill={`url(#${id}middle)`} />
        <path d={valley} fill={`url(#${id}slope)`} />
        <path d={forest} fill={`url(#${id}near)`} />
        <path fill={`url(#${id}veil)`} d="M0 0H1200V350H0Z" />
      </svg>
      <svg className="sky-flight" viewBox="0 0 142 42" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M28 19q7 0 10 4q3 -6 9 -8 M62 10q6 1 8 4q4 -4 8 -4 M8 34q4 -1 6 2q2 -4 6 -5 M99 19q4 0 5 2q3 -3 6 -3"/>
      </svg>
    </div>
  );
});
