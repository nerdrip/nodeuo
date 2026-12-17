import { cycleAt } from '../world/realm-cycle.js';
import { regionalScene } from '../world/regional-scene.js';
import { gameHour } from '../world/sky.js';

export function skyConditions(world, night, underground, now = Date.now(), atmosphere) {
  const hour = gameHour(world.skyClock, now);
  const sunset = hour == null ? 0 : Math.max(0, 1 - Math.min(Math.abs(6 - hour), Math.abs(19 - hour)) * 0.66);
  const weather = atmosphere ?? world.localWeather;
  const kind = weather?.kind;
  const power = Math.min(1, Math.max(0, (weather?.particles ?? 0) / (atmosphere ? 70 : 55)));
  let rain = kind === 0 || kind === 1 ? power : 0;
  let snow = kind === 2 ? power : 0;
  let storm = kind === 1 ? power : kind === 3 || kind === 4 ? 0.42 : 0;
  if (underground) return { rain: 0, snow: 0, storm: 0, haze: 0.2, sunset: 0 };
  const front = atmosphere ? null : regionalScene(world, now).front;
  const season = cycleAt(world,now);
  let fog = atmosphere?.fog ?? 0;
  if (fog) storm = 0;
  if (front) {
    const { intensity, kind } = front;
    if (kind === 'storm') storm = Math.max(intensity, storm);
    if (kind === 'rain' || kind === 'storm') rain = Math.max(intensity, rain);
    if (kind === 'snow') snow = Math.max(intensity, snow);
    if (kind === 'fog') fog = intensity;
  }
  return {
    ...(atmosphere && { sharedWeather: true }),
    ...(atmosphere && (rain || storm || snow || fog) && { windX: atmosphere.windX, windY: atmosphere.windY }),
    ...(atmosphere?.wetness && { wetness: atmosphere.wetness }),
    ...(front && { windX: front.windX, windY: front.windY, wetness: front.wetness }),
    ...(season.strength && {seasonPhase:Math.round(season.phase*64)/64,seasonStrength:season.strength}),
    rain,
    snow,
    storm,
    haze: Math.max(fog, storm * 0.73, rain * 0.48, snow * 0.62),
    // Quantise the window projection so an otherwise idle room can sleep.
    dayArc: hour==null?0:Math.round(Math.sin((hour-12)*Math.PI/12)*32)/32,
    sunset: (Math.round(sunset * 32) / 32) * (1 - night),
  };
}
