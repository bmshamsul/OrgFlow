/** Opens an image inside the app (PO decision 2026-12-20). The bytes come through the generated
 * client with the session's token, are kept in the cache folder only while the viewer is open, and
 * are shown with the React Native Image. A person with the Documents "open only" level sees a
 * watermark with their name, email and the time of opening; the sharing sheet is offered only to
 * someone who may download. Pinch zoom needs a gesture library that is not installed, so a tap
 * switches between fitting the screen and the real size, which scrolls in both directions. */
import { documentsView, filesView } from "@orgflow/api-client";
import { Download, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { call } from "../admin/api";
import { removeCopy, shareDownloaded, writeCopy } from "../files";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import { Button, ErrorText, Txt } from "../ui";

export type ViewSource = { kind: "file" } | { kind: "document"; version?: number };

export function FileViewerModal({
  file,
  source,
  watermark,
  canDownload,
  onClose,
}: {
  file: { id: string; name: string };
  source: ViewSource;
  /** The text of the watermark; ``null`` shows none. */
  watermark: string | null;
  canDownload: boolean;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [state, setState] = useState<
    | { phase: "loading" }
    | { phase: "failed" }
    | { phase: "ready"; uri: string; width: number; height: number }
  >({ phase: "loading" });
  const [full, setFull] = useState(false);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const result = await call(
        source.kind === "document"
          ? documentsView({
              path: { document_id: file.id },
              query: source.version ? { version: source.version } : {},
              parseAs: "arrayBuffer",
            })
          : filesView({ path: { file_id: file.id }, parseAs: "arrayBuffer" }),
      );
      if (!live) return;
      if (!result.ok) return setState({ phase: "failed" });
      try {
        const data = result.data as unknown as ArrayBuffer;
        const written = writeCopy(file, data);
        setBytes(data);
        Image.getSize(
          written.uri,
          (width, height) => live && setState({ phase: "ready", uri: written.uri, width, height }),
          () => live && setState({ phase: "failed" }),
        );
      } catch {
        if (live) setState({ phase: "failed" });
      }
    })();
    return () => {
      live = false;
      removeCopy(file.id);
    };
    // The viewer is mounted per file; a changed source means a new viewer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lines = useMemo(
    () => (watermark ? Array.from({ length: 14 }, (_, i) => i) : []),
    [watermark],
  );
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView
        style={[styles.screen, { backgroundColor: theme.surface }]}
        testID="file-viewer"
      >
        <View style={styles.bar}>
          <Txt variant="cardTitle" style={styles.name} numberOfLines={1}>
            {file.name}
          </Txt>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("fileClose")}
            onPress={onClose}
            style={styles.close}
            testID="file-viewer-close"
          >
            <X size={22} color={theme.text} />
          </Pressable>
        </View>
        {watermark ? (
          <Txt variant="secondary" tone="secondary" style={styles.note}>
            {t("viewerOpenOnly")}
          </Txt>
        ) : null}
        <View style={[styles.stage, { borderColor: theme.border }]}>
          {state.phase === "loading" ? (
            <Txt variant="secondary" tone="secondary" style={styles.centered}>
              {t("attachmentOpening")}
            </Txt>
          ) : state.phase === "failed" ? (
            <View style={styles.centered}>
              <ErrorText testID="file-viewer-error">{t("viewerFailed")}</ErrorText>
            </View>
          ) : full ? (
            <ScrollView horizontal testID="file-viewer-full">
              <ScrollView>
                <Pressable
                  onPress={() => setFull(false)}
                  accessibilityRole="button"
                  accessibilityLabel={t("viewerFitScreen")}
                >
                  <Image
                    source={{ uri: state.uri }}
                    style={{ width: state.width, height: state.height }}
                    accessibilityLabel={file.name}
                  />
                </Pressable>
              </ScrollView>
            </ScrollView>
          ) : (
            <Pressable
              style={styles.fit}
              onPress={() => setFull(true)}
              accessibilityRole="button"
              accessibilityLabel={t("viewerFullSize")}
              testID="file-viewer-fit"
            >
              <Image
                source={{ uri: state.uri }}
                style={styles.image}
                resizeMode="contain"
                accessibilityLabel={file.name}
              />
            </Pressable>
          )}
          {watermark && state.phase === "ready" ? (
            <View style={styles.mark} pointerEvents="none" testID="file-viewer-watermark">
              <View style={styles.markGrid}>
                {lines.map((i) => (
                  <Txt
                    key={i}
                    variant="secondary"
                    style={[styles.markText, { color: theme.text }]}
                    numberOfLines={1}
                  >
                    {watermark}
                  </Txt>
                ))}
              </View>
            </View>
          ) : null}
        </View>
        {canDownload && bytes ? (
          <View style={styles.actions}>
            <Button
              label={t("viewerShare")}
              kind="outlined"
              icon={Download}
              onPress={() => void shareDownloaded(file, bytes)}
              testID="file-viewer-share"
            />
          </View>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.md,
  },
  name: { flex: 1 },
  close: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  note: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  stage: { flex: 1, marginHorizontal: space.sm, borderWidth: StyleSheet.hairlineWidth },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg },
  fit: { flex: 1 },
  image: { flex: 1, width: "100%", height: "100%" },
  actions: { padding: space.lg },
  mark: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, overflow: "hidden" },
  markGrid: {
    position: "absolute",
    top: "-30%",
    left: "-40%",
    width: "180%",
    height: "160%",
    justifyContent: "space-around",
    transform: [{ rotate: "-24deg" }],
  },
  markText: { opacity: 0.22, fontWeight: "600", fontSize: 14 },
});

/** The watermark text: who is looking and when. */
export function watermarkText(person: { name: string; email: string }, now: Date): string {
  const when = now.toLocaleString();
  return person.name && person.name !== person.email
    ? `${person.name} · ${person.email} · ${when}`
    : `${person.email} · ${when}`;
}
