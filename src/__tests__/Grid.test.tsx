import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Grid } from "../Grid";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, protocol = "asset") =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
}));

const imgList = ["/photos/a.png", "/photos/b.jpg", "C:\\photos\\c.webp"];

const renderGrid = (
  url = "/photos/b.jpg",
  versions: Record<string, number> = {},
) => {
  const props = {
    url,
    imgList,
    versions,
    onClickBlank: vi.fn(async () => {}),
    onClickThumb: vi.fn(async (_e: unknown, _item: string) => {}),
  };
  const { container } = render(<Grid {...props} />);
  return { props, container };
};

describe("Grid", () => {
  it("shows a thumbnail for each image with its file name", () => {
    renderGrid();

    expect(screen.getByAltText("a.png")).toBeInTheDocument();
    expect(screen.getByAltText("b.jpg")).toBeInTheDocument();
    expect(screen.getByAltText("c.webp")).toBeInTheDocument();
  });

  it("requests thumbnails through the tauview protocol", () => {
    renderGrid();

    expect(screen.getByAltText("a.png")).toHaveAttribute(
      "src",
      `tauview://localhost/${encodeURIComponent("/photos/a.png")}?size=thumb`,
    );
  });

  it("reloads the thumbnails of rewritten files", () => {
    renderGrid("/photos/b.jpg", { "a.png": 2 });

    expect(screen.getByAltText("a.png").getAttribute("src")).toMatch(
      /\?size=thumb&v=2$/,
    );
    expect(screen.getByAltText("b.jpg").getAttribute("src")).toMatch(
      /\?size=thumb$/,
    );
  });

  it("marks and focuses the current image", () => {
    renderGrid("/photos/b.jpg");

    expect(screen.getByAltText("b.jpg")).toHaveClass("thumb", "current");
    expect(screen.getByAltText("a.png")).not.toHaveClass("current");
    expect(screen.getByAltText("b.jpg").closest("button")).toHaveFocus();
  });

  it("opens the clicked thumbnail without closing as a blank click", () => {
    const { props } = renderGrid();

    fireEvent.click(screen.getByAltText("c.webp"));

    expect(props.onClickThumb).toHaveBeenCalledTimes(1);
    expect(props.onClickThumb.mock.calls[0][1]).toBe("C:\\photos\\c.webp");
    expect(props.onClickBlank).not.toHaveBeenCalled();
  });

  it("closes when the blank area is clicked", () => {
    const { props, container } = renderGrid();

    fireEvent.click(container.querySelector(".thumb-container") as Element);

    expect(props.onClickBlank).toHaveBeenCalledTimes(1);
  });

  it("closes when Escape is pressed", () => {
    const { props } = renderGrid();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.keyDown(window, { key: "Enter" });

    expect(props.onClickBlank).toHaveBeenCalledTimes(1);
  });
});
