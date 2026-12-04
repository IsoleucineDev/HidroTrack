const dark = {
  margin: '#0a1220', water: '#08101b', land: '#1a2633', frame: '#2b3e54',
  coast: '#788b9c', grid: 'rgba(156,173,191,.12)', coordinate: '#95aabd',
  bathymetry: '#526982', waterway: '#324d65', road: '#516076', building: '#283548',
  drain: '#7291a9', drainEnd: '#bccdd7', pipeline: '#52657d', platform: '#71869c',
  label: '#b1bfcc', waterLabel: '#9facbd', secondaryLabel: '#a8b6c4',
  overviewLabel: '#a9bfd4', bathymetryLabel: '#aab9c8',
  wind: '#6a7c91', current: '#475d77', tide: '#899baa',
  probability10: '#cab2db', probability50: '#e7c9eb',
  floating: 'rgba(255,228,214,.52)', stranded: 'rgba(255,166,82,.65)',
  receiverBase: '#0b1220', receiverActive: '#eef5fd', receiverLabel: '#c8d9e2',
  receiverActiveLabel: '#f1f5fb',
  origin: '#ffad65', selection: '#adc3d6',
  scaleBase: '#0b1220', scaleLine: '#9bb0c7', scaleText: '#a9bbd0',
  particleTrail: 'rgba(209,184,226,.38)', cloudTrail: '#e6c4ff', cloudHalo: '#10101f',
};

const light: typeof dark = {
  margin: '#ebf1e7', water: '#dcefe7', land: '#cedbbd', frame: '#82998a',
  coast: '#516c59', grid: 'rgba(59,94,73,.18)', coordinate: '#425f50',
  bathymetry: '#648579', waterway: '#648276', road: '#586c53', building: '#a9b99d',
  drain: '#355f56', drainEnd: '#304f43', pipeline: '#678276', platform: '#4f6f61',
  label: '#2e4937', waterLabel: '#325649', secondaryLabel: '#435f51',
  overviewLabel: '#304f40', bathymetryLabel: '#425f50',
  wind: '#4e6e60', current: '#617a6c', tide: '#355b4d',
  probability10: '#68407a', probability50: '#4c255e',
  floating: 'rgba(56,33,65,.68)', stranded: 'rgba(136,60,14,.9)',
  receiverBase: '#f7faf4', receiverActive: '#18372b', receiverLabel: '#244b3d',
  receiverActiveLabel: '#18372b',
  origin: '#9b430b', selection: '#3a604d',
  scaleBase: '#f7faf4', scaleLine: '#4f6f5d', scaleText: '#3d594b',
  particleTrail: 'rgba(77,44,101,.46)', cloudTrail: '#47265e', cloudHalo: '#f5eafd',
};

export const mapPalettes = { dark, light };
export type MapPalette = typeof dark;

export const lightReceivers = {
  anp: '#006b55', poblado: '#00676d', hospital: '#00665f', toma: '#00647a',
};
