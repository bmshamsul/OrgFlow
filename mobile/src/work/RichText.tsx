/** Formatted task text on the phone: built from the parsed tree as Text elements. No HTML, and
 * only http, https and mailto addresses are pressable. */
import { Linking, StyleSheet, Text, View } from "react-native";

import { isSafeHref, parseRichText, type Inline } from "../richtext";
import { fonts, space, useTheme, type Palette } from "../theme";
import { Txt } from "../ui";

function runs(nodes: Inline[], theme: Palette, keyPrefix = ""): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}${index}`;
    switch (node.type) {
      case "bold":
        return (
          <Text key={key} style={styles.bold}>
            {runs(node.children, theme, `${key}.`)}
          </Text>
        );
      case "italic":
        return (
          <Text key={key} style={styles.italic}>
            {runs(node.children, theme, `${key}.`)}
          </Text>
        );
      case "link":
        return isSafeHref(node.href) ? (
          <Text
            key={key}
            style={[styles.link, { color: theme.primary }]}
            accessibilityRole="link"
            onPress={() => {
              if (isSafeHref(node.href)) void Linking.openURL(node.href);
            }}
          >
            {runs(node.children, theme, `${key}.`)}
          </Text>
        ) : (
          <Text key={key}>{runs(node.children, theme, `${key}.`)}</Text>
        );
      default:
        return node.text;
    }
  });
}

export function RichText({ value, testID }: { value: string; testID?: string }) {
  const theme = useTheme();
  const blocks = parseRichText(value);
  if (!blocks.length) return null;
  return (
    <View style={styles.root} testID={testID}>
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return (
            <Txt
              key={index}
              variant={block.level === 2 ? "sectionTitle" : "cardTitle"}
              accessibilityRole="header"
            >
              {runs(block.children, theme)}
            </Txt>
          );
        }
        if (block.type === "list") {
          return (
            <View key={index} style={styles.list}>
              {block.items.map((item, i) => (
                <View key={i} style={styles.item}>
                  <Txt style={styles.marker}>{block.ordered ? `${i + 1}.` : "•"}</Txt>
                  <Txt style={styles.itemText}>{runs(item, theme)}</Txt>
                </View>
              ))}
            </View>
          );
        }
        return <Txt key={index}>{runs(block.children, theme)}</Txt>;
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.sm },
  bold: { fontFamily: fonts.bold },
  italic: { fontStyle: "italic" },
  link: { textDecorationLine: "underline" },
  list: { gap: space.xs, paddingLeft: space.sm },
  item: { flexDirection: "row", gap: space.sm },
  marker: { minWidth: 20 },
  itemText: { flex: 1 },
});
