import type { WesternSunSign } from '@renderer/types/authServiceType'

export type ZodiacGlyphNode =
  | { type: 'path'; d: string }
  | { type: 'circle'; cx: number; cy: number; r: number }

/**
 * Classic Western astrological glyphs, drawn as monoline marks inside a 24 viewBox.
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
