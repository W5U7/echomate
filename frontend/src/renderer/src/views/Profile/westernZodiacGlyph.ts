import type { WesternSunSign } from '@renderer/types/authServiceType'

export const WESTERN_SUN_SIGNS = [
  'aries',
  'taurus',
  'gemini',
  'cancer',
  'leo',
  'virgo',
  'libra',
  'scorpio',
  'sagittarius',
  'capricorn',
  'aquarius',
  'pisces'
] as const satisfies readonly WesternSunSign[]

export type ZodiacGlyphNode =
  | { type: 'path'; d: string }
  | { type: 'circle'; cx: number; cy: number; r: number }

/**
 * Classic Western astrological glyphs, drawn as jewelry-style monoline marks.
 * Padding is kept inside a 24 viewBox so 14px badges and 128px watermarks share one drawing.
 */
export const WESTERN_ZODIAC_GLYPHS: Record<WesternSunSign, readonly ZodiacGlyphNode[]> = {
  aries: [{ type: 'path', d: 'M6.4 19C6.4 12.6 8.7 7.1 12 5.6C15.3 7.1 17.6 12.6 17.6 19' }],
  taurus: [
    { type: 'circle', cx: 12, cy: 14.55, r: 4.25 },
    { type: 'path', d: 'M7.7 11C7.7 6.2 9.6 4.7 12 4.7C14.4 4.7 16.3 6.2 16.3 11' }
  ],
  gemini: [{ type: 'path', d: 'M8.4 5.8V18.2M15.6 5.8V18.2M6.7 5.8H17.3M6.7 18.2H17.3' }],
  cancer: [
    { type: 'circle', cx: 8.4, cy: 8.55, r: 2.3 },
    { type: 'path', d: 'M10.6 8.9C13.8 9.2 15.4 11.5 15.4 14.3' },
    { type: 'circle', cx: 15.6, cy: 15.45, r: 2.3 },
    { type: 'path', d: 'M13.4 15.1C10.2 14.8 8.6 12.5 8.6 9.7' }
  ],
  leo: [
    { type: 'circle', cx: 9.15, cy: 10.55, r: 3.4 },
    {
      type: 'path',
      d: 'M12.4 10.35C16.5 9.9 17.55 6.35 14.9 6.2C13.55 6.1 13.4 8.15 14.95 9.15C18.35 11.3 17.15 18.65 11.75 18.65'
    }
  ],
  virgo: [
    { type: 'path', d: 'M5.15 18.6V6.5L8.55 14.55L12.05 6.5V18.6' },
    { type: 'path', d: 'M12.05 6.5L15.4 14.35' },
    { type: 'path', d: 'M15.4 6.5V15.2C15.4 18.05 18.7 18.05 18.7 15' }
  ],
  libra: [
    { type: 'path', d: 'M7.35 10.7C7.35 6.85 16.65 6.85 16.65 10.7' },
    { type: 'path', d: 'M7.35 12.55H16.65' },
    { type: 'path', d: 'M4.7 17.1H19.3' }
  ],
  scorpio: [
    { type: 'path', d: 'M5.15 18.6V6.5L8.55 14.55L12.05 6.5V18.6' },
    { type: 'path', d: 'M12.05 6.5L15.4 14.55V16.55' },
    { type: 'path', d: 'M15.4 16.55L19.15 12.9M16.85 12.9H19.15' }
  ],
  sagittarius: [
    { type: 'path', d: 'M7 17.2L17.05 7.15' },
    { type: 'path', d: 'M13.35 7.15H17.05V10.85' },
    { type: 'path', d: 'M9.35 11.2L13.45 15.3' }
  ],
  capricorn: [
    { type: 'path', d: 'M5.4 8.7L9.95 18.35L14.35 10.15' },
    {
      type: 'path',
      d: 'M14.35 10.15C18 6.6 20.15 12.35 16.7 15.9C15.15 17.55 13.55 16.1 15.05 14.6'
    }
  ],
  aquarius: [
    { type: 'path', d: 'M4.3 9.55C6.5 6.45 9.15 6.45 11.25 9.55C13.35 12.65 16 12.65 19.7 9.55' },
    {
      type: 'path',
      d: 'M4.3 16.15C6.5 13.05 9.15 13.05 11.25 16.15C13.35 19.25 16 19.25 19.7 16.15'
    }
  ],
  pisces: [
    { type: 'path', d: 'M8.55 5.2C4.7 8.2 4.7 15.8 8.55 18.8' },
    { type: 'path', d: 'M15.45 5.2C19.3 8.2 19.3 15.8 15.45 18.8' },
    { type: 'path', d: 'M6.2 12H17.8' }
  ]
}

export function identityElementTone(
  element: 'fire' | 'earth' | 'air' | 'water' | null | undefined
): 'fire' | 'earth' | 'air' | 'water' | 'unset' {
  if (element === 'fire' || element === 'earth' || element === 'air' || element === 'water') {
    return element
  }
  return 'unset'
}

export type ZodiacStar = {
  x: number
  y: number
  r?: number
}

export type ZodiacConstellation = {
  stars: readonly ZodiacStar[]
  lines: ReadonlyArray<readonly [number, number]>
}

/**
 * Identity-card star maps. These are projected from real sky positions, not freehand sketches.
 *
 * Stick figures match the IAU constellation maps drawn for Sky & Telescope by Alan MacRobert,
 * as compiled by Martin Krzywinski from the Yale Bright Star Catalogue (J2000 RA/Dec).
 * IAU does not freeze one official stick figure; this is the figure family shown on
 * https://www.iau.org/public/themes/constellations/
 *
 * Projection: east is left, north is up, equal aspect (the constellation is not stretched
 * to fill a square), fitted into a 24 viewBox with 3.5 padding. Star radius scales with
 * visual magnitude. A couple of visual doubles (alpha Lib, alpha Gem) keep the IAU position
 * but use the brighter component people actually see.
 */
export const WESTERN_ZODIAC_CONSTELLATIONS: Record<WesternSunSign, ZodiacConstellation> = {
  aries: {
    stars: [
      { x: 20.5, y: 16.8, r: 0.5 }, // Mesarthim mag4.75
      { x: 20.17, y: 14.97, r: 0.8 }, // Sheratan mag2.64
      { x: 16.39, y: 11.78, r: 0.94 }, // Hamal mag2.00
      { x: 3.5, y: 7.2, r: 0.58 } // Bharani mag3.63
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3]
    ]
  },
  taurus: {
    stars: [
      { x: 20.5, y: 14.8, r: 0.59 }, // omi Tau mag3.60
      { x: 20.2, y: 14.44, r: 0.56 }, // HDS 433 mag3.74
      { x: 18.96, y: 19.22, r: 0.5 }, // 10 Tau mag4.28
      { x: 15.91, y: 13.03, r: 0.62 }, // lam Tau mag3.47
      { x: 15.59, y: 16.36, r: 0.52 }, // nu. Tau mag3.91
      { x: 13.46, y: 11.43, r: 0.58 }, // Prima Hyadum mag3.65
      { x: 13.06, y: 10.44, r: 0.55 }, // Secunda Hyadum mag3.76
      { x: 12.33, y: 9.61, r: 0.6 }, // Ain mag3.53
      { x: 11.4, y: 10.97, r: 1.19 }, // Aldebaran mag0.85
      { x: 4.95, y: 4.78, r: 1.02 }, // Elnath mag1.65
      { x: 3.5, y: 8.6, r: 0.72 } // Tianguan mag3.00
    ],
    lines: [
      [0, 1],
      [0, 2],
      [1, 3],
      [1, 4],
      [3, 5],
      [5, 6],
      [5, 8],
      [6, 7],
      [7, 9],
      [8, 10]
    ]
  },
  gemini: {
    stars: [
      { x: 20.5, y: 12.11, r: 0.5 }, // KUI 23AB mag4.16
      { x: 18.69, y: 12.62, r: 0.66 }, // Propus mag3.28
      { x: 17.34, y: 12.61, r: 0.75 }, // Tejat mag2.88
      { x: 16.33, y: 14.16, r: 0.5 }, // nu. Gem mag4.15
      { x: 14.86, y: 16.72, r: 0.96 }, // Alhena mag1.93
      { x: 13.81, y: 10.86, r: 0.72 }, // Mebsuta mag2.98
      { x: 13.58, y: 19.08, r: 0.64 }, // Alzirr mag3.36
      { x: 12.32, y: 4.92, r: 0.59 }, // FOX 150A mag3.60
      { x: 10.42, y: 13.92, r: 0.55 }, // Mekbuda mag3.79
      { x: 9.24, y: 7.42, r: 0.5 }, // BU 1009AB mag4.41
      { x: 8.07, y: 16.63, r: 0.59 }, // STF 1061 mag3.58
      { x: 7.73, y: 12.97, r: 0.6 }, // Wasat mag3.53
      { x: 6.79, y: 9.06, r: 0.55 }, // OCC 132 mag3.79
      { x: 6.22, y: 6.38, r: 0.5 }, // A 2124AB mag4.18
      { x: 5.3, y: 6.31, r: 1.03 }, // Castor mag1.58
      { x: 5.08, y: 9.67, r: 0.5 }, // 69 Gem mag4.06
      { x: 3.65, y: 11.35, r: 0.59 }, // STT 179 mag3.57
      { x: 3.5, y: 8.91, r: 1.13 } // Pollux mag1.14
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 5],
      [3, 5],
      [4, 8],
      [5, 9],
      [6, 10],
      [7, 9],
      [8, 11],
      [9, 12],
      [9, 13],
      [10, 11],
      [11, 15],
      [12, 15],
      [13, 14],
      [15, 16],
      [15, 17]
    ]
  },
  cancer: {
    stars: [
      { x: 16.56, y: 20.5, r: 0.61 }, // Altarf mag3.52
      { x: 10.74, y: 9.83, r: 0.5 }, // Asellus Borealis mag4.66
      { x: 10.44, y: 12.71, r: 0.51 }, // Asellus Australis mag3.94
      { x: 10.0, y: 3.5, r: 0.5 }, // STF 1268A mag4.02
      { x: 7.44, y: 18.18, r: 0.5 } // Acubens mag4.25
    ],
    lines: [
      [0, 2],
      [1, 2],
      [1, 3],
      [2, 4]
    ]
  },
  leo: {
    stars: [
      { x: 20.5, y: 7.26, r: 0.5 }, // BU 105AB mag4.46
      { x: 19.67, y: 8.77, r: 0.5 }, // Alterf mag4.31
      { x: 18.0, y: 8.39, r: 0.72 }, // 17 Leo mag2.98
      { x: 17.19, y: 7.34, r: 0.53 }, // Rasalas mag3.88
      { x: 15.48, y: 11.69, r: 0.61 }, // WRH 18AB mag3.52
      { x: 15.35, y: 13.95, r: 1.08 }, // Regulus mag1.35
      { x: 14.37, y: 8.56, r: 0.62 }, // Adhafera mag3.44
      { x: 13.99, y: 10.24, r: 0.81 }, // Algieba mag2.61
      { x: 7.61, y: 9.92, r: 0.82 }, // Zosma mag2.56
      { x: 7.6, y: 12.32, r: 0.65 }, // Chertan mag3.34
      { x: 6.79, y: 16.74, r: 0.5 }, // sig Leo mag4.05
      { x: 6.46, y: 14.63, r: 0.51 }, // STF 1536AB mag3.94
      { x: 3.5, y: 12.72, r: 0.91 } // Denebola mag2.14
    ],
    lines: [
      [0, 1],
      [0, 3],
      [1, 2],
      [2, 3],
      [2, 4],
      [3, 6],
      [4, 5],
      [4, 7],
      [4, 9],
      [6, 7],
      [7, 8],
      [8, 9],
      [8, 12],
      [9, 11],
      [9, 12],
      [10, 11]
    ]
  },
  virgo: {
    stars: [
      { x: 20.5, y: 9.5, r: 0.5 }, // nu. Vir mag4.03
      { x: 20.04, y: 11.3, r: 0.59 }, // Zavijava mag3.61
      { x: 18.68, y: 8.67, r: 0.5 }, // omi Vir mag4.12
      { x: 17.29, y: 12.21, r: 0.52 }, // Zaniah mag3.89
      { x: 15.24, y: 12.51, r: 0.58 }, // Porrima mag3.65
      { x: 13.93, y: 10.68, r: 0.64 }, // Minelauva mag3.38
      { x: 13.31, y: 7.83, r: 0.76 }, // Vindemiatrix mag2.83
      { x: 12.58, y: 14.05, r: 0.5 }, // MCA 38Aa mag4.38
      { x: 11.14, y: 16.17, r: 1.16 }, // Spica mag0.98
      { x: 10.24, y: 12.19, r: 0.64 }, // Heze mag3.37
      { x: 7.7, y: 11.38, r: 0.5 }, // tau Vir mag4.26
      { x: 6.35, y: 14.22, r: 0.5 }, // Syrma mag4.08
      { x: 3.8, y: 14.09, r: 0.53 }, // mu. Vir mag3.88
      { x: 3.5, y: 11.25, r: 0.56 } // 109 Vir mag3.72
    ],
    lines: [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 4],
      [4, 5],
      [4, 7],
      [4, 9],
      [5, 6],
      [7, 8],
      [9, 10],
      [9, 11],
      [10, 13],
      [11, 12]
    ]
  },
  libra: {
    stars: [
      { x: 17.0, y: 9.01, r: 0.78 }, // Zubenelgenubi mag2.75
      { x: 14.21, y: 16.75, r: 0.66 }, // Brachium mag3.29
      { x: 11.51, y: 3.5, r: 0.81 }, // Zubeneschamali mag2.61
      { x: 7.65, y: 8.01, r: 0.52 }, // Zubenelhakrabi mag3.91
      { x: 7.34, y: 19.13, r: 0.59 }, // I 1271AB mag3.58
      { x: 7.0, y: 20.5, r: 0.57 } // RIZ 16 mag3.66
    ],
    lines: [
      [0, 1],
      [0, 2],
      [0, 3],
      [2, 3],
      [3, 4],
      [4, 5]
    ]
  },
  scorpio: {
    stars: [
      { x: 20.5, y: 10.71, r: 0.53 }, // Iklil mag3.88
      { x: 20.2, y: 8.85, r: 0.74 }, // Fang mag2.89
      { x: 19.98, y: 6.75, r: 0.87 }, // Dschubba mag2.32
      { x: 19.21, y: 5.05, r: 0.8 }, // Acrab mag2.62
      { x: 18.23, y: 4.84, r: 0.5 }, // Jabbah mag4.01
      { x: 16.84, y: 8.53, r: 0.74 }, // Alniyat mag2.89
      { x: 15.61, y: 9.04, r: 1.17 }, // Antares mag0.96
      { x: 14.63, y: 10.11, r: 0.76 }, // tau Sco mag2.82
      { x: 12.48, y: 13.77, r: 0.88 }, // Larawag mag2.29
      { x: 12.23, y: 16.03, r: 0.7 }, // Xamidimura mag3.08
      { x: 11.82, y: 18.63, r: 0.58 }, // zet02 Sco mag3.62
      { x: 9.17, y: 19.16, r: 0.65 }, // eta Sco mag3.33
      { x: 6.37, y: 15.58, r: 0.79 }, // Lesath mag2.69
      { x: 5.95, y: 15.46, r: 1.02 }, // Shaula mag1.63
      { x: 5.39, y: 19.01, r: 0.97 }, // Sargas mag1.87
      { x: 4.61, y: 16.62, r: 0.85 }, // kap Sco mag2.41
      { x: 3.84, y: 17.28, r: 0.71 }, // iot01 Sco mag3.03
      { x: 3.5, y: 15.43, r: 0.67 } // Fuyue mag3.21
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [2, 5],
      [3, 4],
      [5, 6],
      [6, 7],
      [7, 8],
      [8, 9],
      [9, 10],
      [10, 11],
      [11, 14],
      [12, 13],
      [12, 15],
      [13, 17],
      [14, 16],
      [15, 16]
    ]
  },
  sagittarius: {
    stars: [
      { x: 20.5, y: 14.8, r: 0.72 }, // Alnasl mag2.99
      { x: 18.72, y: 6.4, r: 0.53 }, // Polis mag3.86
      { x: 17.85, y: 20.48, r: 0.7 }, // BU 760AB mag3.11
      { x: 17.1, y: 14.26, r: 0.79 }, // Kaus Media mag2.70
      { x: 16.39, y: 18.35, r: 0.97 }, // Kaus Australis mag1.85
      { x: 15.53, y: 10.31, r: 0.76 }, // Kaus Borealis mag2.81
      { x: 11.57, y: 11.72, r: 0.68 }, // phi Sgr mag3.17
      { x: 9.42, y: 11.1, r: 0.94 }, // Nunki mag2.02
      { x: 8.87, y: 6.44, r: 0.61 }, // 37 Sgr mag3.51
      { x: 7.77, y: 14.31, r: 0.81 }, // Ascella mag2.60
      { x: 7.31, y: 7.01, r: 0.55 }, // omi Sgr mag3.77
      { x: 6.8, y: 12.33, r: 0.65 }, // tau Sgr mag3.32
      { x: 6.17, y: 6.37, r: 0.74 }, // Albaldah mag2.89
      { x: 3.5, y: 3.52, r: 0.52 } // rho01 Sgr mag3.93
    ],
    lines: [
      [0, 3],
      [0, 4],
      [1, 5],
      [2, 4],
      [3, 4],
      [3, 5],
      [3, 6],
      [4, 9],
      [5, 6],
      [6, 7],
      [6, 9],
      [7, 11],
      [8, 10],
      [8, 12],
      [9, 11],
      [10, 12],
      [12, 13]
    ]
  },
  capricorn: {
    stars: [
      { x: 20.5, y: 6.52, r: 0.5 }, // Prima Giedi mag4.24
      { x: 19.86, y: 8.25, r: 0.7 }, // Dabih Major mag3.08
      { x: 15.09, y: 16.23, r: 0.5 }, // psi Cap mag4.14
      { x: 14.0, y: 17.48, r: 0.5 }, // ome Cap mag4.11
      { x: 11.31, y: 10.11, r: 0.5 }, // tet Cap mag4.07
      { x: 7.37, y: 14.05, r: 0.56 }, // SEE 446A mag3.74
      { x: 4.82, y: 9.68, r: 0.57 }, // Nashira mag3.68
      { x: 3.5, y: 9.27, r: 0.75 } // Deneb Algedi mag2.87
    ],
    lines: [
      [0, 1],
      [0, 4],
      [1, 2],
      [2, 3],
      [3, 5],
      [4, 6],
      [5, 6],
      [6, 7]
    ]
  },
  aquarius: {
    stars: [
      { x: 20.5, y: 12.06, r: 0.55 }, // Albali mag3.77
      { x: 19.96, y: 11.83, r: 0.5 }, // TOK 342A mag4.73
      { x: 15.7, y: 10.34, r: 0.74 }, // Sadalsuud mag2.91
      { x: 11.95, y: 8.04, r: 0.73 }, // Sadalmelik mag2.96
      { x: 11.88, y: 13.97, r: 0.5 }, // iot Aqr mag4.27
      { x: 10.74, y: 11.31, r: 0.5 }, // Ancha mag4.16
      { x: 10.21, y: 8.51, r: 0.54 }, // Sadachbia mag3.84
      { x: 9.82, y: 7.3, r: 0.5 }, // pi. Aqr mag4.66
      { x: 9.43, y: 7.91, r: 0.5 }, // STF 2909B mag4.59
      { x: 8.71, y: 7.95, r: 0.5 }, // eta Aqr mag4.02
      { x: 7.15, y: 13.85, r: 0.5 }, // tau Aqr mag4.01
      { x: 6.82, y: 11.22, r: 0.56 }, // lam Aqr mag3.74
      { x: 6.6, y: 14.83, r: 0.66 }, // Skat mag3.27
      { x: 4.45, y: 10.55, r: 0.5 }, // phi Aqr mag4.22
      { x: 4.05, y: 11.92, r: 0.5 }, // 93 Aqr mag4.39
      { x: 3.5, y: 16.7, r: 0.51 } // b01 Aqr mag3.97
    ],
    lines: [
      [0, 1],
      [1, 2],
      [2, 3],
      [2, 4],
      [3, 5],
      [3, 6],
      [3, 7],
      [5, 11],
      [6, 8],
      [7, 8],
      [8, 9],
      [10, 11],
      [10, 12],
      [11, 13],
      [12, 14],
      [13, 14],
      [14, 15]
    ]
  },
  pisces: {
    stars: [
      { x: 11.06, y: 15.34, r: 0.5 }, // del Psc mag4.43
      { x: 9.59, y: 15.21, r: 0.5 }, // OCC 480 mag4.28
      { x: 8.7, y: 6.05, r: 0.5 }, // tau Psc mag4.51
      { x: 8.48, y: 8.32, r: 0.5 }, // phi Psc mag4.65
      { x: 7.89, y: 7.22, r: 0.5 }, // ups Psc mag4.76
      { x: 6.65, y: 12.13, r: 0.58 }, // Alpherg mag3.62
      { x: 5.63, y: 16.2, r: 0.5 }, // nu. Psc mag4.44
      { x: 5.22, y: 14.69, r: 0.5 }, // Torcular mag4.26
      { x: 3.5, y: 17.32, r: 0.5 }, // Alrescha mag4.33
      { x: 20.5, y: 17.11, r: 0.57 }, // gam Psc mag3.69
      { x: 19.49, y: 17.95, r: 0.5 }, // kap Psc mag4.94
      { x: 19.39, y: 15.83, r: 0.5 }, // tet Psc mag4.28
      { x: 18.15, y: 16.14, r: 0.5 }, // 17 Psc mag4.13
      { x: 17.93, y: 17.73, r: 0.5 }, // lam Psc mag4.50
      { x: 16.15, y: 15.63, r: 0.5 } // 28 Psc mag4.01
    ],
    lines: [
      [0, 1],
      [0, 14],
      [1, 6],
      [2, 3],
      [2, 4],
      [3, 4],
      [3, 5],
      [5, 7],
      [6, 8],
      [7, 8],
      [9, 10],
      [9, 11],
      [10, 13],
      [11, 12],
      [12, 13],
      [12, 14]
    ]
  }
}
