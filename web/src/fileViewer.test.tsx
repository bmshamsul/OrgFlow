import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FileItem, FileViewer, filePaths, kindOf } from "./components/FileViewer";

vi.mock("./session", () => ({
  useSession: () => ({
    me: {
      user: {
        id: "u1",
        email: "tania@zoje.test",
        display_name: "tania",
        must_change_password: false,
      },
      employee: { id: "e1", employee_code: "E1", full_name: "Tania Sarker", job_title: "" },
    },
  }),
}));

const pdf = { id: "f1", name: "policy.pdf", size: 2048, content_type: "application/pdf" };
const download = vi.fn();
vi.mock("./components/download", () => ({
  downloadFrom: (...args: unknown[]) => {
    download(...args);
    return Promise.resolve();
  },
  saveBlob: vi.fn(),
}));

describe("kindOf", () => {
  it("recognises what the application can show", () => {
    expect(kindOf("application/pdf")).toBe("pdf");
    expect(kindOf("image/png")).toBe("image");
    expect(kindOf("video/mp4")).toBe("video");
    expect(kindOf("audio/mpeg")).toBe("audio");
    expect(kindOf("image/svg+xml")).toBeNull();
    expect(
      kindOf("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ).toBeNull();
    expect(kindOf(undefined)).toBeNull();
  });
});

describe("FileItem", () => {
  it("opens a PDF in the viewer and offers a separate download", () => {
    render(<FileItem file={{ ...pdf, previewable: true, can_download: true }} />);
    expect(screen.getByRole("button", { name: "Download policy.pdf" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open policy.pdf" }));
    const frame = screen.getByTitle("policy.pdf");
    expect(frame.getAttribute("src")).toBe("/api/v1/files/f1/view");
    expect(screen.queryByTestId("watermark")).toBeNull();
  });

  it("only downloads a file that cannot be shown", () => {
    const docx = { id: "f2", name: "plan.docx", size: 10, content_type: "application/msword" };
    render(<FileItem file={{ ...docx, previewable: false, can_download: true }} />);
    expect(screen.queryByRole("button", { name: /^Open/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /plan\.docx/ }));
    expect(download).toHaveBeenCalledWith("/api/v1/files/f2", "plan.docx");
  });

  it("says so when a file can be neither shown nor downloaded", () => {
    render(
      <FileItem
        file={{ id: "f3", name: "plan.docx", size: 10, previewable: false, can_download: false }}
      />,
    );
    expect(screen.getByText(/only in the app; this type cannot be shown/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows no download button for a person who may only open the file", () => {
    render(<FileItem file={{ ...pdf, previewable: true, can_download: false }} watermark />);
    expect(screen.queryByRole("button", { name: /^Download/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open policy.pdf" }));
    expect(screen.queryByRole("button", { name: /^Download/ })).toBeNull();
  });
});

describe("FileViewer", () => {
  const paths = filePaths("f1");

  it("shows an image that toggles between fit and full size", () => {
    render(
      <FileViewer
        file={{ id: "f1", name: "scan.png", content_type: "image/png" }}
        paths={paths}
        canDownload
        onClose={() => undefined}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Show at full size" });
    expect(within(toggle).getByAltText("scan.png").getAttribute("src")).toBe(
      "/api/v1/files/f1/view",
    );
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "Fit to screen" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("plays video and audio with native controls and no download when not allowed", () => {
    const { container, rerender } = render(
      <FileViewer
        file={{ id: "f1", name: "clip.mp4", content_type: "video/mp4" }}
        paths={paths}
        watermark
        canDownload={false}
        onClose={() => undefined}
      />,
    );
    const video = container.ownerDocument.querySelector("video");
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(video?.getAttribute("controlslist")).toContain("nodownload");
    expect(screen.getByTestId("watermark")).toBeTruthy();
    rerender(
      <FileViewer
        file={{ id: "f1", name: "talk.mp3", content_type: "audio/mpeg" }}
        paths={paths}
        canDownload
        onClose={() => undefined}
      />,
    );
    expect(container.ownerDocument.querySelector("audio")?.hasAttribute("controls")).toBe(true);
  });

  it("puts the viewer's name, email and time in the watermark of an open-only file", () => {
    render(
      <FileViewer
        file={pdf}
        paths={paths}
        watermark
        canDownload={false}
        onClose={() => undefined}
      />,
    );
    const mark = screen.getByTestId("watermark");
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.textContent).toContain("Tania Sarker · tania@zoje.test");
    expect(mark.querySelectorAll("span").length).toBeGreaterThan(10);
    expect(screen.getByText(/Open only/)).toBeTruthy();
  });

  it("has no watermark when the person may download", () => {
    render(<FileViewer file={pdf} paths={paths} canDownload onClose={() => undefined} />);
    expect(screen.queryByTestId("watermark")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Download policy.pdf" }));
    expect(download).toHaveBeenCalledWith("/api/v1/files/f1", "policy.pdf");
  });

  it("closes with the button and with Escape", () => {
    const close = vi.fn();
    render(<FileViewer file={pdf} paths={paths} canDownload onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledTimes(1);
    const dialog = document.querySelector("dialog") as HTMLDialogElement;
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(close).toHaveBeenCalledTimes(2);
  });
});
