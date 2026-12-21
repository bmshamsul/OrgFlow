import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render, screen } from "@testing-library/react-native";

const mockSeek = jest.fn();
const mockPlay = jest.fn();
const mockPause = jest.fn();
const mockRemove = jest.fn();
const mockShare = jest.fn();
let mockPlaying = false;

jest.mock("react-native-pdf", () => {
  const { View: V } = jest.requireActual<typeof import("react-native")>("react-native");
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  const Mock = (props: { onLoadComplete?: (n: number) => void }) => {
    const done = props.onLoadComplete;
    useEffect(() => done?.(3), []); // eslint-disable-line react-hooks/exhaustive-deps
    return <V testID="pdf-native" />;
  };
  return { __esModule: true, default: Mock };
});
jest.mock("expo-video", () => {
  const { View: V } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    useVideoPlayer: () => ({ loop: false }),
    VideoView: (props: { nativeControls?: boolean }) => (
      <V testID="video-native" accessibilityLabel={String(props.nativeControls)} />
    ),
  };
});
jest.mock("expo-audio", () => ({
  useAudioPlayer: () => ({ play: mockPlay, pause: mockPause, seekTo: mockSeek }),
  useAudioPlayerStatus: () => ({ playing: mockPlaying, currentTime: 30, duration: 120 }),
}));
jest.mock("@orgflow/api-client", () => ({
  filesView: jest.fn(),
  documentsView: jest.fn(),
}));
jest.mock("../src/admin/api", () => ({
  call: async () => ({ ok: true, data: new ArrayBuffer(8) }),
}));
jest.mock("../src/files", () => {
  const actual = jest.requireActual<typeof import("../src/files")>("../src/files");
  return {
    ...actual,
    writeCopy: () => ({ uri: "file:///cache/x" }),
    removeCopy: (id: string) => mockRemove(id),
    shareDownloaded: (...args: unknown[]) => mockShare(...args),
  };
});

import { FileViewerModal } from "../src/viewer/FileViewerModal";

const ID = "11111111-1111-4111-8111-111111111111";

async function open(
  contentType: string,
  opts: { watermark?: string | null; canDownload?: boolean } = {},
) {
  return await render(
    <FileViewerModal
      file={{ id: ID, name: "file", content_type: contentType }}
      source={{ kind: "file" }}
      watermark={opts.watermark ?? null}
      canDownload={opts.canDownload ?? true}
      onClose={() => undefined}
    />,
  );
}

describe("FileViewerModal on the phone", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPlaying = false;
  });

  it("shows a PDF with a page note", async () => {
    await open("application/pdf");
    expect(await screen.findByTestId("pdf-native")).toBeTruthy();
    expect(await screen.findByText("Page 1 of 3")).toBeTruthy();
  });

  it("shows a video with the native controls", async () => {
    await open("video/mp4");
    const video = await screen.findByTestId("video-native");
    expect(video.props.accessibilityLabel).toBe("true");
  });

  it("plays, pauses and seeks audio", async () => {
    await open("audio/mpeg");
    expect(await screen.findByTestId("file-viewer-audio")).toBeTruthy();
    expect(screen.getByText("0:30 / 2:00")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("file-viewer-play"));
    expect(mockPlay).toHaveBeenCalled();
    const seek = screen.getByTestId("file-viewer-seek");
    await fireEvent(seek, "layout", { nativeEvent: { layout: { width: 200 } } });
    await fireEvent.press(seek, { nativeEvent: { locationX: 100 } });
    expect(mockSeek).toHaveBeenCalledWith(60);
  });

  it("pauses audio that is playing", async () => {
    mockPlaying = true;
    await open("audio/mpeg");
    await fireEvent.press(await screen.findByTestId("file-viewer-play"));
    expect(mockPause).toHaveBeenCalled();
  });

  it.each(["application/pdf", "video/mp4", "audio/mpeg"])(
    "puts the watermark over %s and offers no copy to an open-only reader",
    async (type) => {
      await open(type, { watermark: "Ada · ada@example.test · now", canDownload: false });
      const mark = await screen.findByTestId("file-viewer-watermark");
      expect(mark.props.pointerEvents).toBe("none");
      expect(screen.queryByTestId("file-viewer-share")).toBeNull();
      expect(screen.getAllByText("Ada · ada@example.test · now").length).toBeGreaterThan(0);
    },
  );

  it("offers a copy only to someone who may download", async () => {
    await open("application/pdf", { canDownload: true });
    await fireEvent.press(await screen.findByTestId("file-viewer-share"));
    expect(mockShare).toHaveBeenCalled();
  });

  it("deletes the cached copy when the viewer closes", async () => {
    const view = await open("video/mp4");
    await screen.findByTestId("video-native");
    await view.unmount();
    expect(mockRemove).toHaveBeenCalledWith(ID);
  });
});

describe("what the phone can show", () => {
  const { canShowHere, viewKind } =
    jest.requireActual<typeof import("../src/files")>("../src/files");
  it("opens images, PDF, video and audio only when the server marks them previewable", () => {
    expect(canShowHere({ content_type: "application/pdf", previewable: true })).toBe(true);
    expect(canShowHere({ content_type: "video/webm", previewable: true })).toBe(true);
    expect(canShowHere({ content_type: "audio/ogg", previewable: true })).toBe(true);
    expect(canShowHere({ content_type: "application/pdf", previewable: false })).toBe(false);
  });
  it("keeps Word, Excel, PowerPoint and text download only", () => {
    for (const type of [
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "text/plain",
      "image/svg+xml",
    ]) {
      expect(viewKind(type)).toBeNull();
      expect(canShowHere({ content_type: type, previewable: true })).toBe(false);
    }
  });
});
