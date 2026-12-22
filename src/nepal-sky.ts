/** Where the sun, the moon and the stars are over the Annapurna range at a given moment. */

const RADIANS = Math.PI / 180;
/** The camera of the closing scene, and the compass direction it faces. */
const PLACE = { lat: 28.3 * RADIANS, lon: 83.835, facing: 17 * RADIANS };
const NEPAL_MINUTES = 345;

export type Direction = readonly [right: number, up: number, ahead: number];
export type Heavens = Readonly<{
  sun: Direction;
  moon: Direction;
  /** Share of the moon's face that is lit, 0 to 1. */
  moonlit: number;
  /** Turns a star's equatorial direction into the camera's frame, column by column. */
  stars: readonly number[];
}>;

/** Clock time in Nepal, in minutes after midnight. Nepal has kept UTC+5:45 all year since 1986. */
export function nepalMinutes(moment: Date): number {
  return (((moment.getTime() / 60000 + NEPAL_MINUTES) % 1440) + 1440) % 1440;
}

/** The moment on the same Nepali day at which its clocks show the given minutes after midnight. */
export function atNepalMinutes(moment: Date, minutes: number): Date {
  return new Date(moment.getTime() + (minutes - nepalMinutes(moment)) * 60000);
}

/** Low-precision almanac formulas: within about 0.01° for the sun and 1° for the moon. */
export function heavensAt(moment: Date): Heavens {
  const days = moment.getTime() / 86400000 - 10957.5;
  const tilt = (23.439 - 4e-7 * days) * RADIANS;
  const anomaly = (357.528 + 0.9856003 * days) * RADIANS;
  const sunLongitude = (280.46 + 0.9856474 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RADIANS;
  const moonAnomaly = (134.963 + 13.064993 * days) * RADIANS;
  const moonLongitude = (218.316 + 13.176396 * days + 6.289 * Math.sin(moonAnomaly)) * RADIANS;
  const moonLatitude = 5.128 * Math.sin((93.272 + 13.22935 * days) * RADIANS) * RADIANS;
  const sidereal = (280.46061837 + 360.98564736629 * days + PLACE.lon) * RADIANS;

  const [sinLat, cosLat] = [Math.sin(PLACE.lat), Math.cos(PLACE.lat)];
  const [sinFace, cosFace] = [Math.sin(PLACE.facing), Math.cos(PLACE.facing)];
  const [sinTime, cosTime] = [Math.sin(sidereal), Math.cos(sidereal)];
  const turn = (x: number, y: number, z: number): Direction => {
    const meridian = x * cosTime + y * sinTime;
    const east = y * cosTime - x * sinTime;
    const north = z * cosLat - meridian * sinLat;
    return [east * cosFace - north * sinFace, meridian * cosLat + z * sinLat, north * cosFace + east * sinFace];
  };
  const fromEcliptic = (longitude: number, latitude: number): Direction => {
    const [x, y, z] = [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
    return turn(x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt));
  };
  return {
    sun: fromEcliptic(sunLongitude, 0),
    moon: fromEcliptic(moonLongitude, moonLatitude),
    moonlit: (1 - Math.cos(moonLatitude) * Math.cos(moonLongitude - sunLongitude)) / 2,
    stars: [...turn(1, 0, 0), ...turn(0, 1, 0), ...turn(0, 0, 1)],
  };
}

/** What people would call this time of day, from the height of the sun and the side it is on. */
export function dayPart({ sun }: Heavens, minutes: number): string {
  const height = Math.asin(sun[1]) / RADIANS;
  const morning = minutes < 720;
  if (height < -12) return "Night";
  // The peaks stay lit until the sun is about 3° below the horizon.
  if (height < -3) return morning ? "Dawn" : "Dusk";
  if (height < 7) return morning ? "Sunrise" : "Sunset";
  if (height < 25) return morning ? "Morning" : "Late afternoon";
  return morning ? "Morning" : "Afternoon";
}
