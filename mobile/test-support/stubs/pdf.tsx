// Jest stand-in for react-native-pdf (a native view). viewer tests mock it with their own factory.
import { View } from "react-native";
export default function Pdf() {
  return <View testID="pdf-stub" />;
}
