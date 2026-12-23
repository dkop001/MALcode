if (!window.copilotApi) {
  throw new Error(
    'copilotApi is unavailable. Electron preload failed to load.'
  );
}

export const api = window.copilotApi;