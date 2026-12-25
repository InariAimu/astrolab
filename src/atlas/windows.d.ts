import type { SkyWindow } from '../data';

export function geometry(window: SkyWindow, minAltitude: number): {
  contains(azimuth: number, altitude: number): boolean;
  outline: [number, number][];
  floor?: (azimuth: number) => number;
};
