// Jest stand-in for expo-video (native module).
import { View } from "react-native";
export const useVideoPlayer = () => ({ loop: false });
export const VideoView = () => <View testID="video-stub" />;
