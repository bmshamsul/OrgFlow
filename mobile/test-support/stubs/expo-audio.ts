// Jest stand-in for expo-audio (native module).
export const useAudioPlayer = () => ({ play() {}, pause() {}, seekTo: async () => {} });
export const useAudioPlayerStatus = () => ({ playing: false, currentTime: 0, duration: 0 });
