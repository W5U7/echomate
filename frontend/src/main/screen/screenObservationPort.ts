import type { ScreenObservationSettingsRepository } from '../persistence/screenObservationSettingsRepository'
import type { ScreenObservationIpcPort } from '../ipc/registerScreenObservationIpc'
import { captureAllowedWindow } from './captureAllowedWindow'
import { getForegroundWindowHandle } from './foregroundWindow'
import { listCaptureWindows } from './listCaptureWindows'
import type { ScreenCaptureDesktopCapturerPort } from './screenCapturePorts'

export type ScreenObservationPortDependencies = {
  desktopCapturer: ScreenCaptureDesktopCapturerPort
  settingsRepository: ScreenObservationSettingsRepository
  getSelfSourceIds: () => readonly string[]
}

export function createScreenObservationPort(
  dependencies: ScreenObservationPortDependencies
): ScreenObservationIpcPort {
  return {
    captureAllowedWindow: () =>
      captureAllowedWindow({
        desktopCapturer: dependencies.desktopCapturer,
        getCaptureContext: () => dependencies.settingsRepository.readContext(),
        getSelfSourceIds: dependencies.getSelfSourceIds,
        getForegroundWindowHandle
      }),
    listCaptureWindows: () =>
      listCaptureWindows({
        desktopCapturer: dependencies.desktopCapturer,
        selfSourceIds: dependencies.getSelfSourceIds()
      }),
    getCaptureSettings: () => dependencies.settingsRepository.read(),
    setCaptureSettings: (settings) => dependencies.settingsRepository.write(settings),
    clearSessionGrants: () => dependencies.settingsRepository.clearSessionGrants()
  }
}
