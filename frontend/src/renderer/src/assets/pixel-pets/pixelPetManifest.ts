import type { Live2DModelId } from '@shared/live2dModelContract'
import {
  PIXEL_PET_MODEL_IDS,
  type PetEmotion,
  type PixelPetStyle
} from '@shared/petRendererContract'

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
  'thinking',
  'special_0',
  'special_1',
  'sleep',
  'action_0',
  'action_1'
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
  /** Dynamic brow baseline Y in 64x64 sprite grid (used by dog bean brows) */
  browY?: number
  /** Dynamic nose baseline Y in 64x64 sprite grid (used by dog wet nose) */
  noseY?: number
  /** Dynamic ear top anchor Y in 64x64 sprite grid (cat/dog) */
  earY?: number
  /** Translucent internal core center X/Y in 64x64 sprite grid (slime) */
  coreX?: number
  coreY?: number
  /** Dynamic crown top anchor Y in 64x64 sprite grid (slime normal_0 baseline) */
  crownY?: number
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
  /** Optional emotion-keyed overrides so cheeks/mouth/eyes maintain >=3:1 contrast on color-shifted frames (e.g. angry coral slime) */
  emotionPaletteOverrides?: Readonly<Partial<Record<PetEmotion, Partial<PixelPetStylePalette>>>>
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
  thinking: 7,
  special_0: 8,
  special_1: 9,
  sleep: 10,
  action_0: 11,
  action_1: 12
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
    trait: '奶油三花团子猫 · 铃铛红缎带',
    spriteSheetUrl: catSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#3B2830',
      body: '#FFF9F0',
      shade: '#ECDBC9',
      eye: '#2D202C',
      cheek: '#FF9AB2',
      mouth: '#3B2830',
      mouthOpen: '#F26B83'
    },
    faceAnchor: {
      eyeY: 28,
      leftEyeX: 22,
      rightEyeX: 38,
      mouthX: 31,
      mouthY: 36,
      earY: 10,
      vfxPrimaryX: 47,
      vfxPrimaryY: 8,
      vfxSecondaryX: 3,
      vfxSecondaryY: 8
    },
    silhouetteByFrame: {
      normal_0: { left: 12, top: 10, right: 59, bottom: 61 },
      normal_1: { left: 12, top: 8, right: 59, bottom: 61 },
      happy_0: { left: 12, top: 8, right: 59, bottom: 61 },
      happy_1: { left: 12, top: 6, right: 59, bottom: 59 },
      sad: { left: 6, top: 18, right: 59, bottom: 61 },
      angry: { left: 8, top: 14, right: 59, bottom: 61 },
      disappointed: { left: 6, top: 18, right: 59, bottom: 63 },
      thinking: { left: 14, top: 8, right: 57, bottom: 61 },
      special_0: { left: 12, top: 8, right: 59, bottom: 61 },
      special_1: { left: 12, top: 6, right: 59, bottom: 59 },
      sleep: { left: 6, top: 20, right: 59, bottom: 61 },
      action_0: { left: 2, top: 16, right: 55, bottom: 61 },
      action_1: { left: 8, top: 14, right: 57, bottom: 61 }
    }
  },
  dog: {
    style: 'dog',
    modelId: PIXEL_PET_MODEL_IDS.dog,
    name: '像素小狗',
    trait: '元气豆柴 · 抹茶方巾豆豆眉',
    spriteSheetUrl: dogSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#3D261C',
      body: '#F4A950',
      shade: '#DA7F35',
      eye: '#2B1B14',
      cheek: '#FF9494',
      mouth: '#3D261C',
      mouthOpen: '#EC6B7E'
    },
    faceAnchor: {
      eyeY: 26,
      leftEyeX: 21,
      rightEyeX: 39,
      mouthX: 31,
      mouthY: 35,
      browY: 21,
      noseY: 31,
      earY: 12,
      vfxPrimaryX: 47,
      vfxPrimaryY: 9,
      vfxSecondaryX: 3,
      vfxSecondaryY: 9
    },
    silhouetteByFrame: {
      normal_0: { left: 10, top: 12, right: 59, bottom: 61 },
      normal_1: { left: 10, top: 10, right: 61, bottom: 61 },
      happy_0: { left: 10, top: 10, right: 59, bottom: 61 },
      happy_1: { left: 10, top: 8, right: 61, bottom: 59 },
      sad: { left: 6, top: 18, right: 57, bottom: 61 },
      angry: { left: 8, top: 16, right: 57, bottom: 61 },
      disappointed: { left: 6, top: 18, right: 57, bottom: 63 },
      thinking: { left: 7, top: 10, right: 57, bottom: 61 },
      special_0: { left: 10, top: 10, right: 59, bottom: 61 },
      special_1: { left: 10, top: 8, right: 63, bottom: 59 },
      sleep: { left: 6, top: 20, right: 57, bottom: 61 },
      action_0: { left: 4, top: 14, right: 59, bottom: 61 },
      action_1: { left: 8, top: 14, right: 59, bottom: 61 }
    }
  },
  slime: {
    style: 'slime',
    modelId: PIXEL_PET_MODEL_IDS.slime,
    name: '像素史莱姆',
    trait: '晶透凝胶史莱姆 · 迷你小皇冠',
    spriteSheetUrl: slimeSheetUrl,
    cellSize: PIXEL_PET_GRID_SIZE,
    frameIndexByKey: STANDARD_FRAME_INDEX,
    palette: {
      outline: '#163973',
      body: '#57D0FF',
      shade: '#2FA3F7',
      eye: '#142952',
      cheek: '#FF86BA',
      mouth: '#142952',
      mouthOpen: '#FF6FAE'
    },
    emotionPaletteOverrides: {
      angry: {
        outline: '#591228',
        body: '#FF737C',
        shade: '#E63E5B',
        eye: '#2A0815',
        cheek: '#7A0E2B',
        mouth: '#3B0A1B',
        mouthOpen: '#591228'
      },
      sad: {
        outline: '#182E5E',
        body: '#76B2E2',
        shade: '#538BC4',
        eye: '#122248',
        cheek: '#C86A9C',
        mouth: '#182E5E',
        mouthOpen: '#48286B'
      },
      disappointed: {
        outline: '#22365C',
        body: '#63A7E4',
        shade: '#447EB8',
        eye: '#162547',
        cheek: '#C86E9E',
        mouth: '#22365C',
        mouthOpen: '#4C2B6E'
      }
    },
    faceAnchor: {
      eyeY: 42,
      leftEyeX: 22,
      rightEyeX: 38,
      mouthX: 31,
      mouthY: 50,
      coreX: 32,
      coreY: 39,
      crownY: 20,
      vfxPrimaryX: 47,
      vfxPrimaryY: 16,
      vfxSecondaryX: 3,
      vfxSecondaryY: 18
    },
    silhouetteByFrame: {
      normal_0: { left: 8, top: 20, right: 55, bottom: 61 },
      normal_1: { left: 6, top: 22, right: 57, bottom: 61 },
      happy_0: { left: 10, top: 13, right: 53, bottom: 55 },
      happy_1: { left: 6, top: 24, right: 57, bottom: 61 },
      sad: { left: 4, top: 30, right: 59, bottom: 61 },
      angry: { left: 8, top: 18, right: 55, bottom: 61 },
      disappointed: { left: 6, top: 26, right: 57, bottom: 61 },
      thinking: { left: 10, top: 18, right: 53, bottom: 61 },
      special_0: { left: 8, top: 24, right: 59, bottom: 61 },
      special_1: { left: 10, top: 20, right: 53, bottom: 59 },
      sleep: { left: 4, top: 32, right: 59, bottom: 61 },
      action_0: { left: 6, top: 26, right: 57, bottom: 61 },
      action_1: { left: 10, top: 16, right: 53, bottom: 61 }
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
