import type { Live2DModelId } from '@shared/live2dModelContract'
import { PIXEL_PET_MODEL_IDS, type PixelPetStyle } from '@shared/petRendererContract'

import catSheetUrl from './cat.png'
import dogSheetUrl from './dog.png'
import slimeSheetUrl from './slime.png'
import vfxSheetUrl from './vfx-sheet.png'

export const PIXEL_PET_GRID_SIZE = 64
export const PIXEL_VFX_CELL_SIZE = 16

export const PIXEL_BODY_FRAME_KEYS = [
  'normal_0',
  'normal_1',
  'happy_0',
  'happy_1',
  'sad',
  'angry',
  'disappointed',
  'thinking'
] as const

export type PixelPetBodyFrameKey = (typeof PIXEL_BODY_FRAME_KEYS)[number]

export const PIXEL_VFX_CELL_KEYS = [
  'thought_1',
  'thought_2',
  'thought_3',
  'error_bang',
  'happy_sparkle',
  'angry_vein',
  'sad_tear',
  'disappointed_sweat'
] as const

export type PixelVfxCellKey = (typeof PIXEL_VFX_CELL_KEYS)[number]

export interface PixelRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PixelPetStylePalette {
  outline: string
  body: string
  shade: string
  accent: string
  eye: string
  cheek: string
  mouth: string
  mouthOpen: string
}

export interface PixelPetFaceAnchor {
  eyeY: number
  leftEyeX: number
  rightEyeX: number
  mouthX: number
  mouthY: number
  vfxPrimaryX: number
  vfxPrimaryY: number
  vfxSecondaryX: number
  vfxSecondaryY: number
}

export interface PixelPetStyleManifest {
  style: PixelPetStyle
  modelId: Live2DModelId
  name: string
  trait: string
  spriteSheetUrl: string
  cellSize: number
  frameIndexByKey: Readonly<Record<PixelPetBodyFrameKey, number>>
  palette: PixelPetStylePalette
  faceAnchor: PixelPetFaceAnchor
  silhouetteByFrame: Readonly<Record<PixelPetBodyFrameKey, PixelRect>>
}

const STANDARD_FRAME_INDEX: Readonly<Record<PixelPetBodyFrameKey, number>> = {
  normal_0: 0,
  normal_1: 1,
  happy_0: 2,
  happy_1: 3,
  sad: 4,
  angry: 5,
  disappointed: 6,
  thinking: 7
}

export const PIXEL_VFX_SHEET_URL = vfxSheetUrl

export const PIXEL_VFX_INDEX_BY_KEY: Readonly<Record<PixelVfxCellKey, number>> = {
  thought_1: 0,
  thought_2: 1,
  thought_3: 2,
  error_bang: 3,
  happy_sparkle: 4,
  angry_vein: 5,
  sad_tear: 6,
  disappointed_sweat: 7
}

export const PIXEL_PET_MANIFESTS: Readonly<Record<PixelPetStyle, PixelPetStyleManifest>> = {
  cat: {
    style: 'cat',
    modelId: PIXEL_PET_MODEL_IDS.cat,
    name: '像素小猫',
    trait: '奶油橘斑猫 · 柔和蓝项圈',
    spriteSheetUrl: catSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#252B3B',
      body: '#FFF8F0',
      shade: '#E9DFD4',
      accent: '#FF6FAE',
      eye: '#25356B',
      cheek: '#FF86BA',
      mouth: '#252B3B',
      mouthOpen: '#FF6FAE'
    },
    faceAnchor: {
      eyeY: 30,
      leftEyeX: 23,
      rightEyeX: 37,
      mouthX: 31,
      mouthY: 36,
      vfxPrimaryX: 46,
      vfxPrimaryY: 4,
      vfxSecondaryX: 6,
      vfxSecondaryY: 8
    },
    silhouetteByFrame: {
      normal_0: { left: 12, top: 14, right: 56, bottom: 61 },
      normal_1: { left: 12, top: 12, right: 56, bottom: 61 },
      happy_0: { left: 12, top: 14, right: 56, bottom: 61 },
      happy_1: { left: 12, top: 10, right: 56, bottom: 59 },
      sad: { left: 8, top: 18, right: 56, bottom: 61 },
      angry: { left: 10, top: 16, right: 58, bottom: 61 },
      disappointed: { left: 10, top: 20, right: 56, bottom: 63 },
      thinking: { left: 12, top: 12, right: 56, bottom: 61 }
    }
  },
  dog: {
    style: 'dog',
    modelId: PIXEL_PET_MODEL_IDS.dog,
    name: '像素小狗',
    trait: '元气垂耳小狗 · 摇尾巴陪伴',
    spriteSheetUrl: dogSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#3B2820',
      body: '#F6C270',
      shade: '#DC9B43',
      accent: '#5277FF',
      eye: '#2A1B14',
      cheek: '#FF8A8A',
      mouth: '#3B2820',
      mouthOpen: '#E6677B'
    },
    faceAnchor: {
      eyeY: 28,
      leftEyeX: 23,
      rightEyeX: 37,
      mouthX: 31,
      mouthY: 36,
      vfxPrimaryX: 46,
      vfxPrimaryY: 4,
      vfxSecondaryX: 6,
      vfxSecondaryY: 8
    },
    silhouetteByFrame: {
      normal_0: { left: 10, top: 18, right: 54, bottom: 61 },
      normal_1: { left: 10, top: 18, right: 54, bottom: 61 },
      happy_0: { left: 10, top: 16, right: 56, bottom: 61 },
      happy_1: { left: 10, top: 14, right: 54, bottom: 59 },
      sad: { left: 10, top: 18, right: 54, bottom: 61 },
      angry: { left: 10, top: 18, right: 54, bottom: 61 },
      disappointed: { left: 10, top: 20, right: 54, bottom: 63 },
      thinking: { left: 10, top: 16, right: 54, bottom: 61 }
    }
  },
  slime: {
    style: 'slime',
    modelId: PIXEL_PET_MODEL_IDS.slime,
    name: '像素史莱姆',
    trait: '天蓝果冻史莱姆 · Q弹形变',
    spriteSheetUrl: slimeSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#21325E',
      body: '#54C8FF',
      shade: '#5277FF',
      accent: '#6BE3C0',
      eye: '#182449',
      cheek: '#FF88B8',
      mouth: '#182449',
      mouthOpen: '#FF6FAE'
    },
    faceAnchor: {
      eyeY: 38,
      leftEyeX: 23,
      rightEyeX: 37,
      mouthX: 31,
      mouthY: 45,
      vfxPrimaryX: 46,
      vfxPrimaryY: 12,
      vfxSecondaryX: 6,
      vfxSecondaryY: 16
    },
    silhouetteByFrame: {
      normal_0: { left: 12, top: 22, right: 52, bottom: 60 },
      normal_1: { left: 10, top: 24, right: 54, bottom: 60 },
      happy_0: { left: 12, top: 18, right: 52, bottom: 60 },
      happy_1: { left: 8, top: 24, right: 56, bottom: 60 },
      sad: { left: 8, top: 32, right: 56, bottom: 60 },
      angry: { left: 12, top: 22, right: 52, bottom: 60 },
      disappointed: { left: 8, top: 30, right: 56, bottom: 60 },
      thinking: { left: 14, top: 18, right: 50, bottom: 60 }
    }
  }
}

export const PIXEL_PET_STYLE_OPTIONS: readonly PixelPetStyleManifest[] = [
  PIXEL_PET_MANIFESTS.cat,
  PIXEL_PET_MANIFESTS.dog,
  PIXEL_PET_MANIFESTS.slime
]

export function getPixelPetManifest(style: PixelPetStyle): PixelPetStyleManifest {
  return PIXEL_PET_MANIFESTS[style]
}
