/** Opens a file inside the app (PO decision 2026-12-20, extended 2026-12-21 05:45): images with the
 * React Native Image, PDF with react-native-pdf (pages scroll, pinch and double tap zoom), video with
 * expo-video (native controls) and audio with expo-audio (play, pause, seek). The bytes come through the
 * generated client with the session's token, are kept in the cache folder only while the viewer is open
 * and are deleted when it closes. A person with the Documents "open only" level sees a watermark with
 * their name, email and the time of opening over every type; the sharing sheet is offered only to
 * someone who may download. Images have no pinch zoom (no gesture library): a tap switches between
 * fitting the screen and the real size. */
import { documentsView, filesView } from "@orgflow/api-client";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { Download, Pause, Play, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import {
  type LayoutChangeEvent,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import Pdf from "react-native-pdf";
import { SafeAreaView } from "react-native-safe-area-context";

import { call, type Outcome } from "../admin/api";
import { removeCopy, shareDownloaded, viewKind, writeCopy } from "../files";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import { Button, ErrorText, Txt } from "../ui";

export type ViewSource =
  | { kind: "file" }
  | { kind: "document"; version?: number }
  /** A document the server draws on request (a printable record): the caller makes the call. */
  | { kind: "load"; load: () => Promise<Outcome<unknown>> };

export function FileViewerModal({
  file,
  source,
  watermark,
  canDownload,
  onClose,
}: {
  file: { id: string; name: string; content_type?: string };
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
  const kind = viewKind(file.content_type) ?? "image";
  const [full, setFull] = useState(false);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const result =
        source.kind === "load"
          ? await source.load()
          : await call(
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
        if (kind !== "image") {
          setState({ phase: "ready", uri: written.uri, width: 0, height: 0 });
          return;
        }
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
          ) : kind === "pdf" ? (
            <PdfPane uri={state.uri} onFailed={() => setState({ phase: "failed" })} />
          ) : kind === "video" ? (
            <VideoPane uri={state.uri} />
          ) : kind === "audio" ? (
            <AudioPane uri={state.uri} />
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

function PdfPane({ uri, onFailed }: { uri: string; onFailed: () => void }) {
  const [pages, setPages] = useState<{ page: number; count: number } | null>(null);
  return (
    <View style={styles.fit} testID="file-viewer-pdf">
      <Pdf
        source={{ uri }}
        style={styles.pdf}
        trustAllCerts={false}
        enableDoubleTapZoom
        minScale={1}
        maxScale={5}
        onLoadComplete={(count: number) => setPages({ page: 1, count })}
        onPageChanged={(page: number, count: number) => setPages({ page, count })}
        onError={onFailed}
      />
      {pages ? (
        <Txt variant="secondary" tone="secondary" style={styles.pageNote} testID="file-viewer-page">
          {t("viewerPage", { page: pages.page, count: pages.count })}
        </Txt>
      ) : null}
    </View>
  );
}

function VideoPane({ uri }: { uri: string }) {
  const player = useVideoPlayer({ uri }, (p) => {
    p.loop = false;
  });
  return (
    <VideoView
      player={player}
      style={styles.fit}
      nativeControls
      contentFit="contain"
      testID="file-viewer-video"
    />
  );
}

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function AudioPane({ uri }: { uri: string }) {
  const theme = useTheme();
  const player = useAudioPlayer({ uri });
  const status = useAudioPlayerStatus(player);
  const [width, setWidth] = useState(0);
  const duration = status.duration || 0;
  const ratio = duration > 0 ? Math.min(1, status.currentTime / duration) : 0;
  const seek = (x: number) => {
    if (width > 0 && duration > 0) {
      void player.seekTo((Math.max(0, Math.min(width, x)) / width) * duration);
    }
  };
  return (
    <View style={styles.audio} testID="file-viewer-audio">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status.playing ? t("viewerPause") : t("viewerPlay")}
        onPress={() => (status.playing ? player.pause() : player.play())}
        style={[styles.playButton, { backgroundColor: theme.primary }]}
        testID="file-viewer-play"
      >
        {status.playing ? (
          <Pause size={28} color={theme.onPrimary} />
        ) : (
          <Play size={28} color={theme.onPrimary} />
        )}
      </Pressable>
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel={t("viewerSeek")}
        accessibilityValue={{
          min: 0,
          max: Math.round(duration),
          now: Math.round(status.currentTime),
        }}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        onPress={(e) => seek(e.nativeEvent.locationX)}
        style={styles.seekHit}
        testID="file-viewer-seek"
      >
        <View style={[styles.seekTrack, { backgroundColor: theme.border }]}>
          <View
            style={[
              styles.seekFill,
              { backgroundColor: theme.primary, width: `${Math.round(ratio * 100)}%` },
            ]}
          />
        </View>
      </Pressable>
      <Txt variant="secondary" tone="secondary" testID="file-viewer-time">
        {clock(status.currentTime)} / {clock(duration)}
      </Txt>
    </View>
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
  pdf: { flex: 1, width: "100%" },
  pageNote: { textAlign: "center", paddingVertical: space.xs },
  audio: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.lg,
    padding: space.lg,
  },
  playButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  seekHit: { alignSelf: "stretch", height: 48, justifyContent: "center" },
  seekTrack: { height: 6, borderRadius: 3, overflow: "hidden" },
  seekFill: { height: 6 },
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
